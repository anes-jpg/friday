import assert from "node:assert/strict"

export function fixtureOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || Number(url.port) < 1024
    || Number(url.port) > 65535 || url.port === "1420" || url.username || url.password
    || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Use an explicitly owned http://127.0.0.1:<test-port> origin, excluding user-owned port 1420, credentials, paths and queries")
  }
  return url.origin
}

export async function installSavedPreviewGuard(context, origin) {
  const forbiddenAttempts = [], allowedRequests = [], allowedHmrConnections = [], requestFailures = []
  let sequence = 0, phase = "setup", pageCount = 0
  const target = value => { try { const url = new URL(String(value), origin); return url.origin + url.pathname } catch { return String(value).slice(0, 120) } }
  const forbid = (kind, operation, value = "") => forbiddenAttempts.push({ sequence: ++sequence, phase, kind, operation: String(operation).slice(0, 180), target: target(value) })
  const isFixtureDocument = url => url.origin === origin && url.pathname === "/tests/fixtures/saved-notch-preview.html"
    && [...url.searchParams].every(([key, value]) => key === "desktop" && value === "0" || key === "strict" && value === "1")
  const isHmr = (value, protocols) => {
    try {
      const url = new URL(value)
      return url.protocol === "ws:" && "http://" + url.host === origin && url.pathname === "/"
        && url.searchParams.has("token") && [...url.searchParams.keys()].every(key => key === "token")
        && protocols.length === 1 && protocols[0] === "vite-hmr"
    } catch { return false }
  }
  const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' " + origin.replace("http:", "ws:") + "; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  await context.exposeBinding("__fridaySavedPreviewReport", ({ frame }, entry) => {
    forbid(typeof entry?.kind === "string" ? entry.kind : "invalid-guard-report",
      typeof entry?.operation === "string" ? entry.operation : "unknown", typeof entry?.target === "string" ? entry.target : frame.url())
  })
  await context.addInitScript(({ origin }) => {
    if (location.origin !== origin) return
    const attempts = [], pending = []
    const describe = value => {
      try { const url = new URL(typeof value === "object" && value !== null && "url" in value ? value.url : String(value), origin); return url.origin + url.pathname }
      catch { return String(value).slice(0, 120) }
    }
    const forbid = (kind, operation, value = "") => {
      const entry = { kind, operation, target: describe(value) }
      attempts.push(entry)
      pending.push(window.__fridaySavedPreviewReport(entry).catch(error => { console.error("Saved-preview guard reporting failed: " + error.message) }))
    }
    Object.defineProperty(window, "__fridaySavedPreviewGuard", { value: Object.freeze({
      origin, forbid,
      flush: () => Promise.all(pending),
      get count() { return attempts.length },
      get attempts() { return attempts.map(entry => ({ ...entry })) },
    }) })
    const replace = (object, key, replacement) => {
      if (!object || typeof object[key] !== "function") return
      try { Object.defineProperty(object, key, { configurable: true, writable: true, value: replacement }) }
      catch { forbid("guard-install", "Cannot guard " + key) }
    }
    const reject = (kind, operation, value) => { forbid(kind, operation, value); return Promise.reject(new DOMException("Blocked by saved-preview fixture guard", "SecurityError")) }
    const stop = (kind, operation, value) => { forbid(kind, operation, value); throw new DOMException("Blocked by saved-preview fixture guard", "SecurityError") }
    replace(window, "fetch", (...args) => reject("application-fetch", "fetch", args[0]))
    replace(XMLHttpRequest.prototype, "open", function(...args) { return stop("application-fetch", "XMLHttpRequest.open", args[1]) })
    replace(navigator, "sendBeacon", url => { forbid("application-fetch", "sendBeacon", url); return false })
    replace(window, "open", url => { forbid("runtime", "window.open", url); return null })
    if (navigator.serviceWorker) replace(Object.getPrototypeOf(navigator.serviceWorker), "register", url => reject("service-worker", "register", url))
    if (navigator.mediaDevices) for (const name of ["getUserMedia", "getDisplayMedia", "enumerateDevices"]) replace(navigator.mediaDevices, name, () => reject("runtime-media", name))
    if (navigator.clipboard) for (const name of ["read", "readText", "write", "writeText"]) replace(navigator.clipboard, name, () => reject("runtime-clipboard", name))
    if (window.speechSynthesis) replace(window.speechSynthesis, "speak", () => stop("runtime-speech", "speechSynthesis.speak"))
    replace(HTMLMediaElement.prototype, "play", () => reject("runtime-media", "HTMLMediaElement.play"))
    for (const name of ["Worker", "SharedWorker", "EventSource", "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection", "AudioContext", "webkitAudioContext", "SpeechRecognition", "webkitSpeechRecognition"]) {
      if (typeof window[name] !== "function") continue
      replace(window, name, new Proxy(window[name], { construct(_constructor, args) { return stop("runtime", name, args[0]) } }))
    }
    if (window.WebSocket) {
      const NativeWebSocket = window.WebSocket
      replace(window, "WebSocket", new Proxy(NativeWebSocket, { construct(constructor, args) {
        let url
        try { url = new URL(String(args[0]), origin) } catch { return stop("application-websocket", "Invalid WebSocket URL", args[0]) }
        const protocols = Array.isArray(args[1]) ? args[1] : [args[1]]
        const hmr = url.protocol === "ws:" && "http://" + url.host === origin && url.pathname === "/"
          && url.searchParams.has("token") && [...url.searchParams.keys()].every(key => key === "token")
          && protocols.length === 1 && protocols[0] === "vite-hmr"
        if (!hmr) return stop("application-websocket", "WebSocket", args[0])
        return Reflect.construct(constructor, args)
      } }))
    }
    document.addEventListener("securitypolicyviolation", event => forbid("csp-block", event.violatedDirective, event.blockedURI))
  }, { origin })
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), kind = request.resourceType()
    const asset = url.origin === origin && ["script", "stylesheet", "font", "image"].includes(kind)
      && (url.pathname === "/tests/fixtures/saved-notch-preview.tsx" || url.pathname === "/@vite/client"
        || url.pathname === "/@react-refresh" || url.pathname.startsWith("/src/")
        || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@id/"))
    if (request.method() !== "GET" || !(kind === "document" && isFixtureDocument(url) || asset)) {
      forbid(url.origin === origin ? "unexpected-fixture-request" : "external-request", request.method() + " " + kind, url.href)
      await route.abort("blockedbyclient")
      return
    }
    try {
      // No redirect is followed, including redirects returned by the owned test server.
      // Avoid reusing local connections after observed ECONNRESET transfers
      // from the owned Vite server during actual guarded asset downloads.
      // Retain zero redirects/retries and the fatal route-error ledger.
      const response = await route.fetch({ headers: { ...request.headers(), connection: "close" }, maxRedirects: 0, maxRetries: 0, timeout: 90_000 })
      if (response.status() >= 300 && response.status() < 400) {
        forbid("redirect", "HTTP " + response.status(), response.headers().location || url.href)
        await route.abort("blockedbyclient")
        return
      }
      if (response.status() >= 400) forbid("fixture-resource-error", "HTTP " + response.status(), url.href)
      if (kind === "document" && !(await response.text()).includes('name="friday-fixture" content="saved-notch-preview-v2"')) {
        forbid("fixture-identity", "Owned fixture marker missing", url.href)
        await route.abort("blockedbyclient")
        return
      }
      allowedRequests.push({ phase, type: kind, target: target(url.href) })
      await route.fulfill({ response, headers: { ...response.headers(), ...(kind === "document" ? { "content-security-policy": csp } : {}) } })
    } catch (error) {
      forbid("fixture-route-error", error.message, url.href)
      await route.abort("failed").catch(() => {})
    }
  })
  if (typeof context.routeWebSocket !== "function") throw new Error("This verifier requires installed Playwright WebSocket routing")
  await context.routeWebSocket("**/*", async route => {
    if (typeof route.protocols !== "function" || !isHmr(route.url(), route.protocols())) {
      forbid("application-websocket", "Blocked WebSocket route", route.url())
      await route.close({ code: 1008, reason: "Saved-preview fixture origin guard" })
      return
    }
    allowedHmrConnections.push({ phase, target: target(route.url()) })
    route.connectToServer()
  })
  context.on("serviceworker", worker => {
    forbid("service-worker", "Unexpected worker despite serviceWorkers:block", worker.url())
    void context.close().catch(error => forbid("guard-close-error", error.message))
  })
  context.on("requestfailed", request => requestFailures.push({ phase, target: target(request.url()), error: request.failure()?.errorText || "unknown" }))
  context.on("page", page => {
    pageCount++
    if (pageCount > 1) {
      forbid("runtime-popup", "Unexpected page", page.url())
      void page.close().catch(error => forbid("guard-close-error", error.message))
    }
    page.on("pageerror", error => forbid("runtime-pageerror", error.message, page.url()))
    page.on("console", message => { if (message.type() === "error") forbid("runtime-console-error", message.text(), page.url()) })
    page.on("crash", () => forbid("runtime-crash", "Page crashed", page.url()))
    page.on("worker", worker => {
      forbid("runtime-worker", "Unexpected dedicated worker", worker.url())
      void context.close().catch(error => forbid("guard-close-error", error.message))
    })
    page.on("dialog", dialog => { forbid("runtime-dialog", dialog.type(), page.url()); void dialog.dismiss().catch(() => {}) })
    page.on("download", download => { forbid("runtime-download", "Unexpected download", download.url()); void download.cancel().catch(() => {}) })
    page.on("framenavigated", frame => {
      if (frame.url() === "about:blank") return
      let valid = false
      try { valid = !frame.parentFrame() && isFixtureDocument(new URL(frame.url())) } catch { /* report below */ }
      if (!valid) forbid("runtime-navigation", "Unexpected frame/navigation", frame.url())
    })
  })
  const flush = async page => { if (!page.isClosed()) await page.evaluate(async () => { await window.__fridaySavedPreviewGuard?.flush() }) }
  return {
    setPhase(value) { phase = value },
    flush,
    async assertClean(page, label) {
      await flush(page)
      assert.equal(forbiddenAttempts.length, 0, label + ": blocked/forbidden attempts were observed: " + JSON.stringify(forbiddenAttempts))
    },
    snapshot() {
      const counters = Object.fromEntries([...new Set(forbiddenAttempts.map(entry => entry.kind))].map(kind => [kind, forbiddenAttempts.filter(entry => entry.kind === kind).length]))
      return { origin, serviceWorkers: "block", forbiddenAttemptCount: forbiddenAttempts.length, forbiddenCounters: counters,
        forbiddenAttempts: forbiddenAttempts.map(entry => ({ ...entry })), allowedRequestCount: allowedRequests.length, allowedRequests: [...allowedRequests],
        allowedHmrConnectionCount: allowedHmrConnections.length, allowedHmrConnections: [...allowedHmrConnections], requestFailures: [...requestFailures] }
    },
  }
}
