import { describe, expect, it } from "vitest"
import { HARNESS_RUNTIME_DEFAULTS, canonicalHarnessRuntimeConfig, harnessRuntimeDraft, parseHarnessRuntimeConfig, parseHarnessRuntimeDraft, sameHarnessRuntimeConfig, savedHarnessRuntimeConfig, validateHarnessRuntimeConfig } from "../src/lib/harness-runtime-config"

describe("immutable Harness working limits", () => {
  it("keeps the pinned default budgets and canonical identity", () => {
    expect(validateHarnessRuntimeConfig(HARNESS_RUNTIME_DEFAULTS)).toMatchObject({ ok: true, budgets: { messageTokens: 28_672, thresholdTokens: 20_480, retainTokens: 4_587, summaryOutputTokens: 4_096 } })
    expect(canonicalHarnessRuntimeConfig(undefined)).toBeNull()
    expect(canonicalHarnessRuntimeConfig(null)).toBeNull()
    expect(canonicalHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS })).toBeNull()
    expect(sameHarnessRuntimeConfig(HARNESS_RUNTIME_DEFAULTS, undefined)).toBe(true)
    expect(savedHarnessRuntimeConfig(undefined)).toBeNull()
    expect(() => savedHarnessRuntimeConfig(HARNESS_RUNTIME_DEFAULTS)).toThrow(/not canonical/)
  })
  it("calculates larger windows and the exact pinned floating boundary", () => {
    expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 131_072, maxOutputTokens: 8_192 })).toMatchObject({ ok: true, budgets: { thresholdTokens: 104_857, retainTokens: 19_660, summaryOutputTokens: 4_096 } })
    expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 46_080, compactionThresholdPercent: 70 })).toMatchObject({ ok: true, budgets: { thresholdTokens: 32_255 } })
    expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens: 256 })).toMatchObject({ ok: true, budgets: { summaryOutputTokens: 256 } })
    expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 16_384 })).toMatchObject({ ok: true, budgets: { thresholdTokens: 4_096 } })
  })
  it.each([
    null, [], "32768", { schemaVersion: 1 }, { ...HARNESS_RUNTIME_DEFAULTS, extra: true },
    { ...HARNESS_RUNTIME_DEFAULTS, schemaVersion: 2 }, { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: "32768" },
    ...[16_383, 1_049_600, 32_769, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN].map(contextWindowTokens => ({ ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens })),
    ...[0, 255, 257, 33_024, 4096.5, true].map(maxOutputTokens => ({ ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens })),
    ...[49, 91, 80.5].map(compactionThresholdPercent => ({ ...HARNESS_RUNTIME_DEFAULTS, compactionThresholdPercent })),
    ...[4, 41, 16.5].map(retainRecentPercent => ({ ...HARNESS_RUNTIME_DEFAULTS, retainRecentPercent })),
  ])("refuses malformed or unsupported data %#", value => {
    expect(validateHarnessRuntimeConfig(value).ok).toBe(false)
    expect(() => parseHarnessRuntimeConfig(value)).toThrow()
    expect(sameHarnessRuntimeConfig(value, null)).toBe(value === null)
  })
  it("refuses individually valid limits that exhaust pressure or retained-history space", () => {
    for (const patch of [{ maxOutputTokens: 24_576 }, { maxOutputTokens: 20_480, retainRecentPercent: 40 }, { contextWindowTokens: 16_384, maxOutputTokens: 8_192 }]) expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, ...patch }).ok).toBe(false)
    expect(validateHarnessRuntimeConfig({ ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens: 20_480, retainRecentPercent: 40 })).toMatchObject({ ok: false, fieldErrors: { retainRecentPercent: expect.any(String) } })
  })
  it("returns independent copies and distinguishes each saved policy field", () => {
    const source = { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 }
    const captured = canonicalHarnessRuntimeConfig(source)
    source.contextWindowTokens = 131_072
    expect(captured?.contextWindowTokens).toBe(65_536)
    expect(sameHarnessRuntimeConfig(captured, source)).toBe(false)
    for (const patch of [{ contextWindowTokens: 131_072 }, { maxOutputTokens: 8_192 }, { compactionThresholdPercent: 70 }, { retainRecentPercent: 20 }]) expect(sameHarnessRuntimeConfig(captured, { ...captured, ...patch })).toBe(false)
  })
  it.each(["", " ", "1e5", "4,096", "4096.0", "-256", "+4096", "Infinity"])("keeps incomplete or noninteger typing out of saved defaults: %s", input => {
    expect(parseHarnessRuntimeDraft({ ...harnessRuntimeDraft(null), maxOutputTokens: input })).toMatchObject({ ok: false, fieldErrors: { maxOutputTokens: expect.any(String) } })
  })
  it("round-trips valid string drafts without mutating defaults", () => {
    const draft = harnessRuntimeDraft(null)
    draft.contextWindowTokens = "65536"
    expect(parseHarnessRuntimeDraft(draft)).toMatchObject({ ok: true, config: { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 } })
    expect(HARNESS_RUNTIME_DEFAULTS.contextWindowTokens).toBe(32_768)
  })
})
