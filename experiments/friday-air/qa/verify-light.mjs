import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const demoRoot = resolve(here, "..")
const sourceRoot = resolve(demoRoot, "src")
const output = resolve(here, "light")
const playwrightPath = process.argv[2] || "C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"
const executablePath = process.argv[3] || "C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe"
const origin = process.argv[4] || "http://127.0.0.1:1430"
const { chromium } = createRequire(resolve(playwrightPath, "package.json"))("playwright")
const evidence = { checkedAt: new Date().toISOString(), origin, checks: [], layouts: [], screenshots: [], errors: [], externalRequests: [] }
const check = name => evidence.checks.push({ name, passed: true })
const widgetKey = "friday-air:light-widgets:v1"
const sentinelKey = "friday.live-timers.v1"
const sentinelValue = '{"qaSentinel":"preserve-original-friday-state"}'
await mkdir(output, { recursive: true })

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const children = await Promise.all(entries.map(entry => entry.isDirectory() ? sourceFiles(resolve(directory, entry.name)) : /\.[jt]sx?$/.test(entry.name) ? [resolve(directory, entry.name)] : []))
  return children.flat()
}

const manifest = JSON.parse(await readFile(resolve(demoRoot, "package.json"), "utf8"))
const declaredPackages = new Set(Object.keys(manifest.dependencies))
for (const file of await sourceFiles(sourceRoot)) {
  const source = await readFile(file, "utf8")
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)) {
    const specifier = match[1]
    if (specifier.startsWith(".")) {
      const target = resolve(dirname(file), specifier)
      assert(target.startsWith(sourceRoot + sep), `${relative(demoRoot, file)} imports outside the isolated demo: ${specifier}`)
    } else {
      const packageName = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]
      assert(declaredPackages.has(packageName), `${relative(demoRoot, file)} imports an undeclared dependency: ${specifier}`)
    }
  }
  assert(!/\b(?:invokeCommand|fetch|getUserMedia)\s*\(|@tauri-apps|__TAURI__/.test(source), `${relative(demoRoot, file)} contains native or network execution`)
  if (/Light(?:App|Widgets|Conversation)\.tsx$/.test(file)) {
    assert(!/:\s*any\b|\bas\s+any\b|style=\{\{/.test(source), `${relative(demoRoot, file)} contains forbidden TypeScript any or inline JSX style`)
  }
}
check("All demo source imports stay in its source tree or declared existing packages; no native/network execution")

const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", acceptDownloads: true })
await context.route("**/*", route => {
  const url = route.request().url()
  if (url.startsWith(origin + "/") || url.startsWith("data:") || url.startsWith("blob:")) return route.continue()
  evidence.externalRequests.push(url)
  return route.abort()
})
const page = await context.newPage()
page.setDefaultTimeout(12000)
page.on("pageerror", error => evidence.errors.push(error.message))
const nav = page.getByRole("navigation", { name: "Main navigation" })
const rail = page.locator(".light-widget-rail")
const toggle = page.getByRole("button", { name: "Your day", exact: true })

async function open(view = "home") {
  await page.goto(`${origin}/?view=${view}`, { waitUntil: "networkidle" })
  await page.locator(".light-app").waitFor()
  await page.evaluate(() => document.fonts.ready)
}
async function shot(name) {
  const path = resolve(output, `${name}.png`)
  await page.screenshot({ path, fullPage: true })
  evidence.screenshots.push(path)
}
async function layout(label) {
  const result = await page.evaluate(() => {
    const viewport = { width: innerWidth, height: innerHeight }
    const overflow = [...document.querySelectorAll(".light-app button,.light-app input,.light-app textarea,.light-app select")].filter(element => {
      const box = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0 && (box.left < -1 || box.right > innerWidth + 1)
    }).map(element => ({ label: element.getAttribute("aria-label") || element.textContent?.trim().slice(0, 60), left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right }))
    return { viewport, pageWidth: document.documentElement.scrollWidth, overflow }
  })
  evidence.layouts.push({ label, ...result })
  assert(result.pageWidth <= result.viewport.width + 1, `${label}: horizontal page overflow`)
  assert.deepEqual(result.overflow, [], `${label}: controls overflow horizontally`)
}
async function ensureRail(opened) {
  if ((await toggle.getAttribute("aria-pressed") === "true") !== opened) await toggle.click()
  await rail.waitFor({ state: opened ? "visible" : "hidden" })
}
async function storageIsolation() {
  const saved = await page.evaluate(key => ({ sentinel: localStorage.getItem(key), keys: Object.keys(localStorage) }), sentinelKey)
  assert.equal(saved.sentinel, sentinelValue, "Original FRIDAY sentinel changed")
  assert(saved.keys.every(key => key === sentinelKey || key.startsWith("friday-air:") || key.startsWith("friday-air.")), `Unexpected storage keys: ${saved.keys}`)
}

try {
  await open()
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), { key: sentinelKey, value: sentinelValue })
  assert.equal(await page.locator(".light-app").getAttribute("data-theme"), "light")
  assert.equal(new URL(page.url()).searchParams.get("theme"), "light")
  await shot("desktop-home")
  await layout("1440 home")
  check("Default route opens Light with a separate sample-state context")

  const message = page.getByRole("textbox", { name: "Message Friday", exact: true })
  await message.fill("A draft I can return to")
  await page.reload({ waitUntil: "networkidle" })
  assert.equal(await message.inputValue(), "A draft I can return to")
  await page.getByRole("button", { name: "Attach sample files", exact: true }).click()
  const contextDialog = page.getByRole("dialog", { name: "Add context", exact: true })
  await contextDialog.getByRole("checkbox", { name: /Notes\.txt/ }).check()
  await contextDialog.getByRole("button", { name: "Attach files", exact: true }).click()
  await contextDialog.waitFor({ state: "hidden" })
  await page.getByRole("button", { name: "Sample voice", exact: true }).click()
  assert.equal(await message.inputValue(), "Plan my day with three clear priorities.")
  await message.fill("Plan my day with two focused blocks.")
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.locator(".light-heard").getByText("Plan my day with two focused blocks.", { exact: true }).waitFor()
  await page.getByRole("region", { name: "Plan for request 1", exact: true }).waitFor()
  assert.match(await page.locator(".light-heard-files").innerText(), /Notes\.txt/)
  await page.locator(".light-send-control").filter({ has: page.locator("svg") }).click()
  await page.getByText("Task stopped. No draft was added.", { exact: true }).waitFor()
  await page.waitForTimeout(3900)
  assert.equal(await page.locator(".light-task-result").count(), 0, "Stopped task produced a late draft")
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await page.locator(".light-task-result").waitFor()
  await page.getByRole("button", { name: "Undo draft", exact: true }).click()
  await page.getByText("The sample draft was removed.", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Restore draft", exact: true }).click()
  await page.locator(".light-result-file").click()
  const draftDialog = page.getByRole("dialog", { name: "Daily plan", exact: true })
  await draftDialog.waitFor()
  const downloadReady = page.waitForEvent("download")
  await draftDialog.getByRole("button", { name: "Download draft", exact: true }).click()
  const downloaded = await downloadReady
  const downloadPath = resolve(output, "sample-daily-plan.txt")
  await downloaded.saveAs(downloadPath)
  assert.match(await readFile(downloadPath, "utf8"), /^Daily plan\n\nA sample plan/)
  await page.keyboard.press("Escape")
  await draftDialog.waitFor({ state: "hidden" })
  await shot("assistant-result")
  check("Draft persistence, editable sample voice, attachment, stop/retry, undo/restore and sample download")

  await page.getByRole("button", { name: "New conversation", exact: true }).click()
  await message.fill("Plan another day")
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.locator(".light-turn").waitFor()
  await page.getByRole("button", { name: "New conversation", exact: true }).click()
  await page.locator(".light-conversation-welcome").waitFor()
  await page.waitForTimeout(3900)
  assert.equal(await page.locator(".light-turn").count(), 0, "New conversation retained a previous run or late result")
  check("New conversation resets the current assistant route and cancels its pending simulation")
  await nav.getByRole("button", { name: "Home", exact: true }).click()

  const taskTitle = "Review the Light workspace"
  await rail.getByLabel("New widget task", { exact: true }).fill(taskTitle)
  await rail.getByRole("button", { name: "Add task", exact: true }).click()
  await rail.getByRole("checkbox", { name: taskTitle, exact: true }).check()
  const note = "Keep the assistant easy to reach.\nChoose only widgets I use."
  await rail.getByLabel("Quick note", { exact: true }).fill(note)
  await rail.getByRole("button", { name: "Add reminder", exact: true }).click()
  const reminder = page.getByRole("dialog", { name: "Add a reminder", exact: true })
  await reminder.getByLabel("Reminder title", { exact: true }).fill("Check the saved layout")
  await reminder.getByLabel("Reminder time", { exact: true }).fill("14:30")
  await reminder.getByRole("button", { name: "Save reminder", exact: true }).click()
  await reminder.waitFor({ state: "hidden" })
  await rail.getByText("Check the saved layout", { exact: true }).waitFor()
  await rail.getByRole("button", { name: "Customize widgets", exact: true }).click()
  const customize = page.getByRole("dialog", { name: "Your widgets", exact: true })
  await customize.getByRole("checkbox", { name: "Show Open files", exact: true }).uncheck()
  await customize.getByRole("button", { name: "Move Quick note up", exact: true }).click()
  await customize.getByRole("button", { name: "Done", exact: true }).click()
  await page.reload({ waitUntil: "networkidle" })
  assert(await rail.getByRole("checkbox", { name: taskTitle, exact: true }).isChecked())
  assert.equal(await rail.getByLabel("Quick note", { exact: true }).inputValue(), note)
  await rail.getByText("Check the saved layout", { exact: true }).waitFor()
  assert.equal(await rail.getByRole("button", { name: "Open sample file: Getting started.md", exact: true }).count(), 0)
  const savedWidgets = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), widgetKey)
  assert(savedWidgets.order.indexOf("note") < savedWidgets.order.indexOf("tasks"), "Widget reordering did not persist")
  await storageIsolation()
  check("Task completion, note, reminder, hidden widgets and order persist after reload")

  await rail.getByRole("button", { name: "Start focus timer", exact: true }).click()
  await page.waitForFunction(() => document.querySelector(".light-focus-time")?.textContent !== "25:00")
  await rail.getByRole("button", { name: "Pause focus timer", exact: true }).click()
  const paused = await rail.locator(".light-focus-time").innerText()
  await page.waitForTimeout(1100)
  assert.equal(await rail.locator(".light-focus-time").innerText(), paused)
  await ensureRail(false)
  await ensureRail(true)
  assert.equal(await rail.locator(".light-focus-time").innerText(), paused, "Hiding the rail reset the paused focus timer")
  await rail.getByRole("button", { name: "Reset focus timer", exact: true }).click()
  assert.equal(await rail.locator(".light-focus-time").innerText(), "25:00")
  check("Focus timer advances, pauses, survives rail toggling, and resets")

  await rail.getByRole("button", { name: "Customize widgets", exact: true }).click()
  await customize.getByRole("checkbox", { name: "Show Open files", exact: true }).check()
  await page.keyboard.press("Escape")
  await customize.waitFor({ state: "hidden" })
  await rail.getByRole("button", { name: "Open sample file: Getting started.md", exact: true }).click()
  const file = page.getByRole("dialog", { name: "Getting started.md", exact: true })
  await file.getByText(/No files on your computer are opened or changed/).waitFor()
  await page.keyboard.press("Escape")
  await file.waitFor({ state: "hidden" })
  await rail.getByRole("button", { name: "Preview routine: Start my day", exact: true }).click()
  const routine = page.getByRole("dialog", { name: "Start my day", exact: true })
  await routine.getByRole("button", { name: "Run preview", exact: true }).click()
  await routine.getByRole("button", { name: "Cancel preview", exact: true }).click()
  await page.waitForTimeout(900)
  assert.equal(await routine.locator('[data-state="complete"]').count(), 0, "Cancelled routine kept progressing")
  await routine.getByRole("button", { name: "Run preview", exact: true }).click()
  await routine.getByText("Preview complete. Nothing outside this demo was changed.", { exact: true }).waitFor()
  await shot("routine-result")
  await page.keyboard.press("Escape")
  check("Sample files and cancellable routine previews work through keyboard-closeable dialogs")

  await nav.getByRole("button", { name: "Workspaces", exact: true }).click()
  await page.locator(".light-center").getByRole("button", { name: "New workspace", exact: true }).click()
  const create = page.getByRole("dialog", { name: "New workspace", exact: true })
  await create.getByLabel("Workspace name", { exact: true }).fill("QA sample workspace")
  await create.getByRole("button", { name: "Create workspace", exact: true }).click()
  await page.reload({ waitUntil: "networkidle" })
  await page.getByRole("heading", { name: "QA sample workspace", exact: true }).waitFor()
  await page.keyboard.press("Control+k")
  const search = page.getByRole("dialog", { name: "Find anything", exact: true })
  await search.getByRole("textbox", { name: "Search Friday Air", exact: true }).fill("Library")
  await search.getByRole("button", { name: "Library", exact: true }).click()
  await page.getByRole("heading", { name: "Library", exact: true }).waitFor()
  check("Workspace creation persists and global search navigates within Light")

  for (const [width, height] of [[1440, 1000], [1024, 768], [715, 668], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await open()
    await layout(`${width} home`)
    await shot(`home-${width}`)
    await ensureRail(true)
    await layout(`${width} widgets`)
    await shot(`widgets-${width}`)
    if (width <= 650) assert.equal(await page.locator(".light-center").isVisible(), false, "Compact Your day should have its own view")
    for (const [label, region] of [["Studio", "Film editor"], ["Automations", "Workflow studio"]]) {
      await nav.getByRole("button", { name: label, exact: true }).click()
      await page.getByRole("region", { name: region, exact: true }).waitFor()
      await layout(`${width} ${label}`)
      await shot(`${label.toLowerCase()}-${width}`)
    }
  }
  check("Home, Your day, Studio and Automations stay usable at 1440, 1024, 715 and 390 pixels")

  await page.setViewportSize({ width: 1440, height: 1000 })
  await open()
  const motion = await page.evaluate(() => [...document.querySelectorAll(".light-app button,.light-app input,.light-app textarea")].filter(element => {
    const style = getComputedStyle(element)
    return style.transitionDuration.split(",").some(value => Number.parseFloat(value) > 0) || style.animationName !== "none"
  }).map(element => element.getAttribute("aria-label") || element.textContent))
  assert.deepEqual(motion, [], "Reduced motion must remove animations and transitions")
  await storageIsolation()
  await page.goto(`${origin}/?concept=archive&theme=daylight&view=home`, { waitUntil: "networkidle" })
  assert.equal(await page.locator(".light-app").count(), 0, "Archived concept did not stay separately accessible")
  await page.locator(".air-app").waitFor()
  await storageIsolation()
  check("Reduced motion is respected and older concepts remain explicit archive routes")
  assert.deepEqual(evidence.errors, [], "Browser page errors")
  assert.deepEqual(evidence.externalRequests, [], "Unexpected external requests")
  check("No browser errors, external requests or original FRIDAY storage writes")
  await writeFile(resolve(output, "verification.json"), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify({ passed: true, checks: evidence.checks.length, layouts: evidence.layouts.length, screenshots: evidence.screenshots.length, report: resolve(output, "verification.json") }, null, 2))
} catch (error) {
  await page.screenshot({ path: resolve(output, "failure.png"), fullPage: true }).catch(() => {})
  await writeFile(resolve(output, "failure.json"), JSON.stringify({ ...evidence, message: String(error), stack: error.stack }, null, 2))
  throw error
} finally {
  await browser.close()
}
