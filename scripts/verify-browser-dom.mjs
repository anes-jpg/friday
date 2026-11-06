import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage()
const source = readFileSync("src-tauri/src/browser_dom.js", "utf8")
const evaluate = request => page.evaluate(({ source, request }) => new Function("request", `return (${source})(request)`)(request), { source, request })
let sequence = 0
const read = async () => { const snapshotId = `snapshot-${++sequence}`; return { ...await evaluate({ operation: "read", snapshotId }), snapshotId } }
const act = (snapshot, label, action, value) => evaluate({ operation: "act", snapshotId: snapshot.snapshotId, node: snapshot.actions.find(control => control.label === label).node, action, value })
try {
  await page.setContent(`<title>Local browser verification</title>
    <label>Name<input id="name" value="  Jane  Doe  "></label>
    <label>Notes<textarea id="notes"></textarea></label>
    <label>Choice<select><option value="a">Alpha</option><option value="b">Beta</option><option value="c" disabled>Closed</option></select></label>
    <button id="save" onclick="document.querySelector('#result').textContent='Saved locally'">Save locally</button><p id="result"></p>
    <input type="password" aria-label="Secret" value="private"><input type="hidden" aria-label="Hidden"><input type="file" aria-label="File">
    <fieldset disabled><button>Blocked</button></fieldset><input readonly aria-label="Read only" value="fixed">
    <button style="display:none">Invisible</button>`)
  let snapshot = await read()
  assert.equal(snapshot.title, "Local browser verification")
  assert.equal(snapshot.actions.find(control => control.label === "Name").value, "  Jane  Doe  ")
  assert(!snapshot.actions.some(control => ["Secret", "Hidden", "File", "Invisible"].includes(control.label)))
  assert(snapshot.actions.find(control => control.label === "Blocked").disabled)
  assert(snapshot.actions.find(control => control.label === "Read only").disabled)
  await act(snapshot, "Name", "fill", "  Renée  ")
  assert.equal(await page.locator("#name").inputValue(), "  Renée  ")
  await assert.rejects(act(snapshot, "Name", "fill", "Replay"), /page changed/)
  snapshot = await read()
  await act(snapshot, "Choice", "select", "b")
  assert.equal(await page.locator("select").inputValue(), "b")
  snapshot = await read()
  await assert.rejects(act(snapshot, "Choice", "select", "c"), /available option/)
  snapshot = await read()
  await act(snapshot, "Save locally", "click")
  assert.equal(await page.locator("#result").textContent(), "Saved locally")
  snapshot = await read()
  await page.locator("#save").evaluate(element => element.replaceWith(element.cloneNode(true)))
  await assert.rejects(act(snapshot, "Save locally", "click"), /control changed/)
  await page.locator("#notes").fill("x".repeat(600))
  snapshot = await read()
  await page.locator("#notes").fill("x".repeat(599) + "y")
  await assert.rejects(act(snapshot, "Notes", "fill", "New notes"), /control changed/)
  snapshot = await read()
  await page.evaluate(() => { location.hash = "changed" })
  await assert.rejects(act(snapshot, "Name", "fill", "Wrong page"), /page changed/)
  snapshot = await read()
  await page.locator("#name").evaluate(element => element.addEventListener("input", () => { element.value = "rejected" }))
  await assert.rejects(act(snapshot, "Name", "fill", "Requested"), /did not retain/)
  console.log("PASS: real DOM read, whitespace, input/select/click readback, excluded controls, replay, replaced node, long-value changes, navigation, rejected input")
} finally { await browser.close() }
