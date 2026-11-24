import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4], out = "scratch/user-components-2026-11-11/attachments"
await mkdir(out, { recursive: true })
const checks = [], errors = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
try {
  for (const theme of ["bright", "dark"]) for (const [width, height, pane] of [[1440, 900, "full"], [1440, 720, "narrow"], [390, 740, "full"], [800, 460, "full"]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    page.on("pageerror", error => errors.push(error.message))
    await page.goto(`${origin}/tests/fixtures/composer-attachments.html?theme=${theme}&pane=${pane}`, { waitUntil: "domcontentloaded" })
    const list = page.getByRole("list", { name: "Attachments", exact: true })
    await list.waitFor()
    check(`${theme}/${width}/${height}/${pane}: saved sources render as cards`, await list.getByRole("listitem").count() === 3)
    check(`${theme}/${width}/${height}/${pane}: saved error is accurate without an unwired retry`, await page.getByRole("button", { name: /Retry/ }).count() === 0 && (await list.textContent()).includes("This PDF has no extracted text"))
    check(`${theme}/${width}/${height}/${pane}: cards stay within the composer`, await list.evaluate(element => [...element.children].every(card => { const r = card.getBoundingClientRect(), parent = element.closest("form").getBoundingClientRect(); return r.left >= parent.left && r.right <= parent.right + 1 })))
    check(`${theme}/${width}/${height}/${pane}: reduced motion has no card entrance`, await list.getByRole("listitem").first().evaluate(element => getComputedStyle(element).animationName === "none"))
    const remove = page.getByRole("button", { name: "Remove source unreadable-brief.pdf", exact: true })
    await remove.scrollIntoViewIfNeeded()
    check(`${theme}/${width}/${height}/${pane}: removal stays reachable`, await remove.evaluate(element => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }))
    await page.screenshot({ path: `${out}/${theme}-${width}-${height}-${pane}.png` })
    await remove.click()
    check(`${theme}/${width}/${height}/${pane}: removing one source preserves the others and never sends`, await page.evaluate(() => window.composerAttachmentsFixture.submitted === 0 && window.composerAttachmentsFixture.selectedIds.join(",") === "attachment-brief,attachment-web" && window.composerAttachmentsFixture.taskId === "attachment-task"))
    await page.evaluate(() => window.composerAttachmentsFixture.switchContext())
    const review = page.getByRole("button", { name: "Review source website-requirements-with-a-long-review-title.md", exact: true })
    await review.press("Enter")
    check(`${theme}/${width}/${height}/${pane}: review opens the exact captured source without redirecting its owner`, await page.evaluate(() => window.composerAttachmentsFixture.captureOpen && window.composerAttachmentsFixture.draft.id === "attachment-brief" && window.composerAttachmentsFixture.draft.projectId === "attachment-project-a" && window.composerAttachmentsFixture.contextProjectId === "attachment-project-b" && window.composerAttachmentsFixture.submitted === 0))
    await page.getByRole("button", { name: "Remove task context", exact: true }).click()
    check(`${theme}/${width}/${height}/${pane}: task removal preserves attachment selection`, await page.evaluate(() => !window.composerAttachmentsFixture.taskId && window.composerAttachmentsFixture.selectedIds.length === 2 && window.composerAttachmentsFixture.submitted === 0))
    await page.close()
  }
  check("No browser exceptions", errors.length === 0)
} finally {
  await writeFile(`${out}/report.json`, JSON.stringify({ checks, errors }, null, 2))
  await browser.close()
}
console.log(JSON.stringify({ checks: checks.length, errors }))
