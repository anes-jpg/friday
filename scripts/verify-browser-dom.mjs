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
  assert(!snapshot.actions.some(control => ["Secret", "Hidden", "Invisible"].includes(control.label)))
  assert.equal(snapshot.actions.find(control => control.label === "File").kind, "upload")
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
  await page.setContent(`<label>Attachment<input type="file"></label><iframe title="Contact form" srcdoc='<label>Frame name<input value="Old"></label><button onclick="document.body.dataset.saved=1">Frame save</button>'></iframe>`)
  await page.frameLocator("iframe").locator("input").waitFor()
  snapshot = await read()
  assert.equal(snapshot.frames[0].status, "readable")
  assert.equal(snapshot.actions.find(control => control.label === "Frame name").frame, "frame-1")
  await act(snapshot, "Frame name", "fill", "Renée in frame")
  assert.equal(await page.frameLocator("iframe").locator("input").inputValue(), "Renée in frame")
  snapshot = await read()
  await page.locator("iframe").evaluate(element => { element.srcdoc = '<label>Frame name<input value="Old"></label>' })
  await page.frameLocator("iframe").locator("input").waitFor()
  await assert.rejects(act(snapshot, "Frame name", "fill", "Stale frame"), /frame changed/)
  snapshot = await read()
  const file = { name: "résumé.txt", size: 7, type: "text/plain", lastModified: 123, sha256: "fixture", base64: Buffer.from("bonjour").toString("base64") }
  let receipt = await evaluate({ operation: "act", snapshotId: snapshot.snapshotId, node: snapshot.actions.find(control => control.label === "Attachment").node, action: "upload", files: [file] })
  assert.equal(receipt.files[0].name, file.name)
  assert(!("base64" in receipt.files[0]))
  assert.equal(await page.locator('input[type="file"]').evaluate(async element => element.files[0].text()), "bonjour")
  snapshot = await read()
  await page.locator('input[type="file"]').evaluate(element => element.addEventListener("change", () => { element.value = "" }))
  await assert.rejects(evaluate({ operation: "act", snapshotId: snapshot.snapshotId, node: snapshot.actions.find(control => control.label === "Attachment").node, action: "upload", files: [file] }), /did not retain/)
  await page.setContent('<iframe title="Other site" src="https://other.example.invalid"></iframe>')
  await page.waitForTimeout(300)
  snapshot = await read()
  assert.equal(snapshot.frames[0].status, "cross-origin")
  console.log("PASS: DOM actions, replay/navigation, long-value/replaced controls, same-origin frame input, frame reload rejection, verified immutable upload, rejected upload and inaccessible frame evidence")
} finally { await browser.close() }
