import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || "C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const executablePath = process.argv[3] || "C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe";
const baseUrl = process.argv[4] || "http://127.0.0.1:1430";
const out = resolve(dirname(fileURLToPath(import.meta.url)), "assistant");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const report = { layouts: [], interactions: [], errors: [], requests: [], findings: [] };

async function setup(theme, size, reducedMotion = "no-preference") {
  const page = await browser.newPage({ viewport: size, reducedMotion, acceptDownloads: true });
  page.on("pageerror", (error) => report.errors.push(error.message));
  page.on("request", (request) => report.requests.push(request.url()));
  await page.addInitScript(() => {
    window.__airClipboard = [];
    window.__airClipboardFailure = false;
    window.__airMicrophoneCalls = 0;
    const intervals = new Map();
    const startInterval = window.setInterval.bind(window);
    const stopInterval = window.clearInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
      const id = startInterval(callback, delay, ...args);
      intervals.set(id, new Error().stack || "");
      return id;
    };
    window.clearInterval = (id) => {
      intervals.delete(id);
      return stopInterval(id);
    };
    Object.defineProperty(window, "__airIntervals", { get: () => [...intervals.values()].filter((stack) => stack.includes("/views/AssistantView.tsx")).length });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text) => {
        if (window.__airClipboardFailure) throw new Error("Clipboard unavailable for verification");
        window.__airClipboard.push(text);
      },
    } });
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      window.__airMicrophoneCalls += 1;
      throw new Error("The demo must not capture a microphone");
    } });
  });
  await page.goto(`${baseUrl}/?theme=${theme}&view=assistant`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.getByRole("heading", { name: "Where shall we start today?" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function layout(page, name) {
  const result = await page.evaluate(() => {
    const bounds = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight };
    };
    return { viewport: { width: innerWidth, height: innerHeight }, scrollWidth: document.documentElement.scrollWidth, main: bounds(".main-content"), view: bounds(".assistant-view"), composer: bounds(".assistant-composer"), prompt: bounds("#assistant-prompt"), send: bounds(".assistant-send-button"), conversation: bounds(".assistant-conversation") };
  });
  report.layouts.push({ name, ...result });
  if (result.scrollWidth > result.viewport.width + 1) report.findings.push(`${name}: horizontal document overflow`);
  if (result.composer.bottom > result.main.bottom + 1 || result.composer.y < result.main.y - 1) report.findings.push(`${name}: composer clipped by the main pane`);
  if (result.send.right > result.viewport.width + 1 || result.send.bottom > result.main.bottom + 1) report.findings.push(`${name}: send control outside visible pane`);
  assert(result.prompt.width > 160, `${name}: prompt width is unusable`);
  await page.screenshot({ path: resolve(out, `${name}.png`), fullPage: true });
}

async function expectNoIntervals(page, label) {
  assert.equal(await page.evaluate(() => window.__airIntervals), 0, `${label}: interval left active`);
}

try {
  for (const theme of ["daylight", "nightfall", "bloom"]) {
    const page = await setup(theme, { width: 1440, height: 1000 });
    await layout(page, `${theme}-desktop-welcome`);
    await expectNoIntervals(page, `${theme} idle`);
    await page.getByRole("button", { name: /^Make a plan/ }).click();
    assert.equal(await page.getByLabel("Message Friday").inputValue(), "Turn my ideas into a simple launch plan.");
    await page.getByRole("button", { name: "Add context", exact: true }).click();
    await page.locator(".assistant-context-picker > button").click();
    await page.getByRole("button", { name: "Remove launch notes context" }).waitFor();
    await page.getByRole("button", { name: "Remove launch notes context" }).click();
    await page.getByRole("button", { name: "Simulate a sample voice utterance" }).click();
    assert.equal(await page.getByLabel("Message Friday").inputValue(), "Help me shape a calmer, more focused week.");
    await page.getByText("Heard · editable sample", { exact: true }).waitFor();
    await page.getByLabel("Message Friday").fill("Help me shape a calmer, more focused week with time to write.");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await page.locator(".assistant-plan .is-current").waitFor();
    assert.equal(await page.evaluate(() => window.__airIntervals), 1, "The sample task owns one active elapsed ticker");
    await page.getByRole("button", { name: "Stop sample task", exact: true }).click();
    await page.getByText("Plan stopped", { exact: true }).waitFor();
    await expectNoIntervals(page, `${theme} cancellation`);
    if (theme === "daylight") await page.waitForTimeout(4600);
    assert.equal(await page.locator(".assistant-result-card").count(), 0);
    assert.equal(await page.locator(".assistant-desk-artifact").count(), 2);
    await page.getByRole("button", { name: "Retry task", exact: true }).click();
    await page.locator(".assistant-result-card").waitFor({ timeout: 10000 });
    await expectNoIntervals(page, `${theme} completion`);
    const replyContrast = await page.locator(".assistant-response-text").last().evaluate((element) => {
      const luminance = (value) => {
        const values = value.match(/[\d.]+/g).slice(0, 3).map(Number).map((channel) => channel / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
        return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
      };
      const foreground = luminance(getComputedStyle(element).color);
      const background = luminance(getComputedStyle(element.closest(".assistant-reply-content")).backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    assert(replyContrast >= 7, `${theme}: body text contrast is ${replyContrast}`);
    assert.equal(await page.locator(".assistant-desk-artifact").count(), 3);
    await layout(page, `${theme}-desktop-result`);
    await page.getByRole("button", { name: "Undo draft", exact: true }).click();
    assert.equal(await page.locator(".assistant-desk-artifact").count(), 2);
    await page.getByRole("button", { name: "Restore draft", exact: true }).click();
    assert.equal(await page.locator(".assistant-desk-artifact").count(), 3);
    const resultOpener = page.locator(".assistant-result-card");
    await resultOpener.click();
    const dialog = page.getByRole("dialog", { name: "Your week, simplified", exact: true });
    await dialog.waitFor();
    await page.keyboard.press("Tab");
    assert.equal(await dialog.evaluate((element) => element.contains(document.activeElement)), true);
    await page.getByRole("button", { name: "Pin to chat", exact: true }).click();
    await page.getByRole("button", { name: "Unpin", exact: true }).waitFor();
    await page.getByRole("button", { name: "Copy artifact text", exact: true }).click();
    assert.match(await page.evaluate(() => window.__airClipboard[0]), /Your week, simplified/);
    await page.evaluate(() => { window.__airClipboardFailure = true; });
    await page.getByRole("button", { name: "Copy artifact text", exact: true }).click();
    await page.getByText("Clipboard access was unavailable. You can select and copy the preview text.", { exact: true }).waitFor();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download draft", exact: true }).click();
    const download = await downloadPromise;
    const downloadPath = resolve(out, `${theme}-${download.suggestedFilename()}`);
    await download.saveAs(downloadPath);
    assert.match(await readFile(downloadPath, "utf8"), /Monday · Choose/);
    await page.screenshot({ path: resolve(out, `${theme}-desktop-artifact.png`), fullPage: true });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await resultOpener.evaluate((element) => element === document.activeElement), true, "Artifact dialog returns focus to its opener");
    assert.equal(await page.locator(".assistant-pinned-mark").count(), 1);
    await page.getByRole("button", { name: "Workspace preferences", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Your space, your pace.", exact: true });
    await settings.waitFor();
    await settings.getByText("Personalize the Friday Air demo. These preferences never change FRIDAY.", { exact: true }).waitFor();
    assert.equal(await settings.evaluate((element) => getComputedStyle(element).getPropertyValue("--surface").trim()), await page.locator(".air-app").evaluate((element) => getComputedStyle(element).getPropertyValue("--surface").trim()));
    assert((await page.evaluate(() => Object.keys(localStorage))).every((key) => key.startsWith("friday-air:")));
    await settings.getByRole("button", { name: "Close dialog", exact: true }).click();
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.getByRole("heading", { name: "Where shall we start today?" }).waitFor();
    assert.equal(await page.locator(".assistant-desk-artifact").count(), 3);
    await page.getByLabel("Message Friday").fill("Make a launch plan");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Projects", exact: true }).click();
    await expectNoIntervals(page, `${theme} route unmount`);
    assert.equal(await page.evaluate(() => window.__airMicrophoneCalls), 0);
    report.interactions.push({ theme, size: "desktop", sampleVoice: true, editedInput: true, contextAttachRemove: true, sendCancelRetry: true, undoRestore: true, artifactFocus: true, pin: true, copyAndFailure: true, download: true, settingsThemeScope: true, isolatedStorage: true, routeCleanup: true });
    await page.close();

    const mobile = await setup(theme, { width: 390, height: 844 });
    await layout(mobile, `${theme}-mobile-welcome`);
    await mobile.getByRole("button", { name: "Simulate a sample voice utterance" }).click();
    await mobile.getByRole("button", { name: "Send message", exact: true }).click();
    await mobile.locator(".assistant-result-card").waitFor({ timeout: 10000 });
    await layout(mobile, `${theme}-mobile-result`);
    await mobile.locator(".assistant-result-card").click();
    const mobileDialog = mobile.getByRole("dialog", { name: "Your week, simplified", exact: true });
    await mobileDialog.waitFor();
    const dialogBounds = await mobileDialog.boundingBox();
    assert(dialogBounds.x >= 0 && dialogBounds.x + dialogBounds.width <= 391 && dialogBounds.y >= 0 && dialogBounds.y + dialogBounds.height <= 845);
    await mobile.screenshot({ path: resolve(out, `${theme}-mobile-artifact.png`), fullPage: true });
    await mobile.getByRole("button", { name: "Close artifact preview", exact: true }).click();
    await expectNoIntervals(mobile, `${theme} mobile completion`);
    assert.equal(await mobile.evaluate(() => window.__airMicrophoneCalls), 0);
    report.interactions.push({ theme, size: "mobile", voiceSend: true, artifactBounds: true, close: true });
    await mobile.close();
  }

  const reduced = await setup("daylight", { width: 1440, height: 1000 }, "reduce");
  const transition = await reduced.locator(".assistant-suggestion").first().evaluate((element) => getComputedStyle(element).transitionDuration);
  assert.equal(transition, "0s");
  await expectNoIntervals(reduced, "reduced motion idle");
  report.interactions.push({ reducedMotion: true });
  await reduced.close();
  assert.deepEqual(report.errors, []);
  const externalRequests = report.requests.filter((url) => /^https?:/.test(url) && new URL(url).hostname !== "127.0.0.1");
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(report.findings, []);
  report.result = "passed";
  console.log(JSON.stringify({ result: report.result, layouts: report.layouts.length, interactionSets: report.interactions.length, errors: report.errors.length }));
} catch (error) {
  report.result = "failed";
  report.failure = error.stack || String(error);
  console.error(report.failure);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
