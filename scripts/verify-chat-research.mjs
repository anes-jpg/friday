import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4], out = process.argv[5] || "scratch/chat-research-2026-11-12/rendered"
await mkdir(out, { recursive: true })
const checks = [], errors = [], pictures = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }

try {
  for (const theme of ["bright", "dark"]) for (const [width, height] of [[1440, 900], [390, 740]]) {
    const prefix = `${theme}/${width}`
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    page.on("pageerror", error => errors.push(error.message))
    page.on("response", response => { if (response.url().includes("chat-research-phone.svg")) pictures.push({ prefix, url: response.url(), status: response.status() }) })
    await page.goto(`${origin}/tests/fixtures/chat-research.html?theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 90000 })
    const answer = page.locator("#message-msg-research-fixture-run-assistant")
    await answer.waitFor()
    const research = answer.getByRole("region", { name: "Retrieved research sources", exact: true })
    await research.waitFor()
    check(`${prefix}: finalized generated view reports failure while global work remains active`, await page.evaluate(() => window.chatResearchFixture.busy) && (await answer.getByRole("alert").textContent()).includes("This generated view could not be completed") && !((await answer.textContent()).includes("Building the generated view")))
    check(`${prefix}: captured details remain beside failed generated markup`, (await research.textContent()).includes("Observed fixture seller page"))
    check(`${prefix}: only successful page evidence and an indexed excerpt are displayed`, await research.locator("[data-research-kind=page]").count() === 1 && await research.locator("[data-research-kind=search]").count() === 1)
    check(`${prefix}: failure receipts and autonomous prose do not produce seller facts`, !((await research.textContent()).includes("Failed evidence must not render")) && !((await research.textContent()).includes("12000")) && !((await research.textContent()).includes("Search seller must not render")))
    const observed = research.locator("[data-research-kind=page]")
    const indexed = research.locator("[data-research-kind=search]")
    check(`${prefix}: indexed excerpts do not become pictures prices or locations`, await indexed.locator("img,.chat-research-product,.chat-research-location").count() === 0)
    check(`${prefix}: price and seller are explicit page declarations`, (await observed.textContent()).includes("Page lists 42000 DZD") && (await observed.textContent()).includes("Seller listed: Page-declared fixture shop") && (await observed.textContent()).includes("availability need checking"))
    check(`${prefix}: source title links to the exact captured page`, await observed.getByRole("link", { name: "Observed fixture seller page", exact: true }).getAttribute("href") === await page.evaluate(() => window.chatResearchFixture.sourceUrl))
    const listing = observed.getByRole("link", { name: "Open listing", exact: true })
    check(`${prefix}: purchase destination retains original query arguments`, await listing.getAttribute("href") === await page.evaluate(() => window.chatResearchFixture.listingUrl) && await listing.getAttribute("target") === "_blank" && (await listing.getAttribute("rel")).includes("noopener"))
    const maps = observed.getByRole("link", { name: "Open map", exact: true })
    check(`${prefix}: coordinate map points at the page's observed coordinates`, await maps.nth(0).getAttribute("href") === "https://www.google.com/maps/search/?api=1&query=35.7%2C-0.64")
    check(`${prefix}: address map retains special characters and source attribution`, await maps.nth(1).getAttribute("href") === "https://www.google.com/maps/search/?api=1&query=Rue%20A%20%26%20B%2C%20Oran%2C%20Algeria" && (await observed.textContent()).includes("Observed address, Oran, Algeria") && await observed.getByText("Location supplied by the page", { exact: true }).count() === 2)
    const thumbnails = observed.locator(".chat-research-gallery img")
    check(`${prefix}: two captured media URLs are rendered as images`, await thumbnails.count() === 2)
    for (const thumbnail of await thumbnails.all()) {
      await thumbnail.scrollIntoViewIfNeeded()
      await page.waitForFunction(image => image.complete && image.naturalWidth > 0, await thumbnail.elementHandle())
      check(`${prefix}: source picture decodes from local HTTP`, await thumbnail.evaluate(image => image.currentSrc.startsWith(location.origin) && image.naturalWidth === 960 && image.naturalHeight === 540))
    }
    const enlarge = observed.getByRole("button", { name: "Enlarge Observed fixture phone front", exact: true })
    const originalPictureUrl = await thumbnails.first().getAttribute("src")
    await enlarge.click()
    const gallery = page.getByRole("dialog", { name: "Observed fixture phone front", exact: true })
    await gallery.waitFor()
    check(`${prefix}: gallery enlargement preserves exact source URL`, await gallery.getByRole("img", { name: "Observed fixture phone front", exact: true }).getAttribute("src") === originalPictureUrl)
    check(`${prefix}: enlarged image and dialog fit the viewport`, await gallery.evaluate(node => { const rect = node.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 && node.scrollWidth <= node.clientWidth + 1 }))
    await gallery.screenshot({ path: `${out}/${theme}-${width}-picture.png` })
    await gallery.getByRole("button", { name: "Close", exact: true }).click()
    await gallery.waitFor({ state: "hidden" })
    check(`${prefix}: closing the image returns keyboard focus`, await enlarge.evaluate(node => document.activeElement === node))
    await observed.getByText("Read captured details", { exact: true }).click()
    check(`${prefix}: actual capture excerpt is available`, (await observed.locator(".chat-research-excerpt p").textContent()).includes("Captured details: used condition"))
    await observed.getByText("Links from this page", { exact: true }).click()
    check(`${prefix}: original extracted link remains available`, await observed.getByRole("link", { name: "Exact source purchase destination", exact: true }).getAttribute("href") === await listing.getAttribute("href"))
    const toggle = answer.getByRole("button", { name: "Recorded 4 tools", exact: true })
    check(`${prefix}: tool payload timeline starts collapsed`, await toggle.getAttribute("aria-expanded") === "false" && await answer.locator(".chat-tool-rows").count() === 0)
    check(`${prefix}: research and its inner controls fit the chat pane`, await research.evaluate(node => {
      const bounds = node.getBoundingClientRect()
      return node.scrollWidth <= node.clientWidth + 1 && [...node.querySelectorAll(".chat-research-source,.chat-research-gallery,.chat-research-product,.chat-research-location,.chat-research-action")].every(child => { const rect = child.getBoundingClientRect(); return child.scrollWidth <= child.clientWidth + 1 && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 }) && document.documentElement.scrollWidth <= innerWidth
    }))
    await page.locator(".talk-scroll").evaluate(container => {
      const source = container.querySelector("[data-research-kind=page]")
      container.scrollTop += source.getBoundingClientRect().top - container.getBoundingClientRect().top - 16
    })
    await page.screenshot({ path: `${out}/${theme}-${width}-source-top.png` })
    await maps.nth(0).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${out}/${theme}-${width}-source-location.png` })
    await toggle.click()
    check(`${prefix}: original failed and recap results remain inspectable in tool history`, await answer.locator(".chat-tool-rows>li").count() === 4 && await answer.locator("[data-tool-status=failed]").count() === 1)
    await toggle.click()

    await page.evaluate(() => window.chatResearchFixture.duplicateCaptures())
    await research.getByText("Partial page capture", { exact: true }).waitFor()
    check(`${prefix}: empty results arrays remain actual page captures`, await research.locator("[data-research-kind=page]").count() === 1 && await research.locator("[data-research-kind=search]").count() === 0)
    check(`${prefix}: later search and thin partial page cannot discard observed partial-page media`, await research.locator(".chat-research-gallery img").count() === 2 && await research.locator(".chat-research-product").count() === 1 && await research.locator(".chat-research-location").count() === 2 && !((await research.textContent()).includes("Later thin capture")) && !((await research.textContent()).includes("Indexed same-source excerpt")))
    check(`${prefix}: strongest partial receipt retains its own title and declared price`, (await research.textContent()).includes("Observed fixture seller page") && (await research.textContent()).includes("Page lists 42000 DZD"))
    await page.evaluate(() => window.chatResearchFixture.richerCapture())
    await research.getByRole("link", { name: "Richer observed seller capture", exact: true }).waitFor()
    check(`${prefix}: later richer whole capture replaces partial source without duplicate cards`, await research.locator("[data-research-kind=page]").count() === 1 && await research.locator(".chat-research-gallery img").count() === 3 && await research.getByText("Partial page capture", { exact: true }).count() === 0 && !((await research.textContent()).includes("Observed fixture seller page")))
    const detailPicture = research.getByRole("img", { name: "Observed fixture phone detail", exact: true })
    await detailPicture.scrollIntoViewIfNeeded()
    await page.waitForFunction(image => image.complete && image.naturalWidth > 0, await detailPicture.elementHandle())
    check(`${prefix}: richer observed picture also decodes through HTTP`, await detailPicture.evaluate(image => image.currentSrc.endsWith("?view=detail") && image.naturalWidth === 960))
    check(`${prefix}: duplicate-capture recovery still fits the pane`, await research.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth))
    await page.evaluate(() => window.chatResearchFixture.productPictures())
    await research.getByRole("link", { name: "Observed product picture capture", exact: true }).waitFor()
    check(`${prefix}: product pictures outrank unrelated thumbnails and omit logo or CAPTCHA`, await research.locator(".chat-research-gallery img").count() === 2 && await research.getByRole("img", { name: "Sony Xperia 1 III Price Algeria", exact: true }).count() === 1 && await research.getByRole("img", { name: "Sony Xperia 1 III rear", exact: true }).count() === 1)
    check(`${prefix}: image selection preserves captured source and listing destinations`, await research.getByRole("link", { name: "Observed product picture capture", exact: true }).getAttribute("href") === await page.evaluate(() => window.chatResearchFixture.sourceUrl) && await research.getByRole("link", { name: "Open listing", exact: true }).getAttribute("href") === await page.evaluate(() => window.chatResearchFixture.listingUrl))

    await page.getByRole("button", { name: "Streaming view", exact: true }).click()
    const streaming = page.locator("[data-fixture-view=stream]")
    await streaming.getByRole("status").filter({ hasText: "Building the generated view" }).waitFor()
    check(`${prefix}: incomplete stream uses actual caller streaming state`, (await streaming.textContent()).includes("Building the generated view") && await streaming.getByRole("alert").count() === 0)
    await page.getByRole("button", { name: "Finish stream", exact: true }).click()
    await streaming.getByRole("alert").waitFor()
    check(`${prefix}: unchanged malformed stream becomes a final error`, (await streaming.textContent()).includes("could not be completed") && !((await streaming.textContent()).includes("Building the generated view")))
    await streaming.getByText("View source", { exact: true }).click()
    check(`${prefix}: malformed original inch-quote source is preserved`, await streaming.locator("pre").textContent() === await page.evaluate(() => window.chatResearchFixture.malformed))
    check(`${prefix}: final error and inspectable source remain in bounded containers`, await streaming.evaluate(node => {
      const source = node.querySelector("pre"), rect = node.getBoundingClientRect()
      return node.scrollWidth <= node.clientWidth + 1 && source.getBoundingClientRect().right <= rect.right + 1 && document.documentElement.scrollWidth <= innerWidth
    }))
    await page.screenshot({ path: `${out}/${theme}-${width}-terminal.png` })
    await page.getByRole("button", { name: "Bracket view", exact: true }).click()
    const repaired = page.locator("[data-fixture-view=repaired]")
    await repaired.getByText("Fixture product details", { exact: true }).waitFor()
    check(`${prefix}: recognized bracket layout renders usable product details`, (await repaired.textContent()).includes("6.5 inch OLED") && (await repaired.textContent()).includes("A formatting issue was repaired for this preview.") && await repaired.getByRole("alert").count() === 0)
    await page.getByRole("button", { name: "Escaped view", exact: true }).click()
    const escaped = page.locator("[data-fixture-view=escaped]")
    await escaped.getByText('6.5" OLED', { exact: true }).waitFor()
    check(`${prefix}: valid escaped quote path and literal regex escapes render without a failure`, (await escaped.textContent()).includes('C:\\notes\\new.txt; literal \\n and \\t') && await escaped.getByRole("alert").count() === 0)
    check(`${prefix}: escaped content fits desktop and narrow panes`, await escaped.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${out}/${theme}-${width}-escaped.png` })
    check(`${prefix}: no execution or seller contact occurred`, await page.evaluate(() => !window.chatResearchFixture.commands.includes("submit_utterance")))
    await page.close()
  }
  check("Captured pictures were fetched successfully for every pane", ["bright/1440", "bright/390", "dark/1440", "dark/390"].every(prefix => pictures.filter(picture => picture.prefix === prefix && picture.status === 200).length >= 2))
  check("No browser exceptions", errors.length === 0)
} finally {
  await writeFile(`${out}/report.json`, JSON.stringify({ checks, errors, pictures, source: "Synthetic recorded research receipts, real ChatTab/MessageShow and local HTTP images. No external seller contacted." }, null, 2))
  await browser.close()
}
console.log(JSON.stringify({ checks: checks.length, errors }))
