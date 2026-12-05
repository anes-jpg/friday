import { describe, expect, it } from "vitest"
import { filterWebsiteDesignTemplates, websiteDesignTemplate, websiteDesignTemplateIds, websiteDesignTemplateSource, websiteDesignTemplates } from "../src/lib/website-design-templates"

describe("business website design starters", () => {
  it("includes practice and architecture starters shaped around their real content needs", () => {
    expect(websiteDesignTemplateIds).toContain("wellness")
    expect(websiteDesignTemplateIds).toContain("architecture")

    const wellness = websiteDesignTemplate("wellness")
    const wellnessSource = websiteDesignTemplateSource("wellness")
    expect(wellness.name).toBe("Wellness & care")
    expect(wellness.sourceUrl).toBe("https://psyche.co")
    expect(wellnessSource).toContain("class=\"wellness-hero\"")
    expect(wellnessSource).toContain("class=\"wellness-options\"")
    expect(wellnessSource).toContain("{{VERIFIED_PRACTICE_INTRODUCTION}}")
    expect(wellnessSource).not.toMatch(/patient rating|success rate|guaranteed cure/i)

    const architecture = websiteDesignTemplate("architecture")
    const architectureSource = websiteDesignTemplateSource("architecture")
    expect(architecture.name).toBe("Architecture & interiors")
    expect(architecture.sourceUrl).toBe("https://normarchitects.com")
    expect(architectureSource).toContain("class=\"architecture-hero\"")
    expect(architectureSource).toContain("class=\"architecture-project-grid\"")
    expect(architectureSource).toContain("{{VERIFIED_FEATURED_PROJECT_NAME}}")
    expect(architectureSource).toContain("grid-template-columns: repeat(12, minmax(0, 1fr))")
  })

  it("adds four source-backed business starters with distinct page structures", () => {
    expect(websiteDesignTemplateIds).toEqual([
      "local-services",
      "studio",
      "creative-practice",
      "wellness",
      "architecture",
      "hospitality",
      "restaurant",
      "chef-counter",
      "food-journal",
      "shop",
      "learning",
      "property",
      "nonprofit",
      "software",
      "publication",
    ])

    const creative = websiteDesignTemplate("creative-practice")
    const restaurant = websiteDesignTemplate("restaurant")
    const chefCounter = websiteDesignTemplate("chef-counter")
    const foodJournal = websiteDesignTemplate("food-journal")

    expect(creative.sourceLabel).toContain("Inspo capture")
    expect(creative.sourceUrl).toBe("https://geex-arts.com/")
    expect(creative.inspoCaptureUrl).toMatch(/^https:\/\//)
    expect(websiteDesignTemplateSource(creative.id)).toContain("class=\"practice-scene\"")
    expect(websiteDesignTemplateSource(creative.id)).not.toContain(creative.inspoCaptureUrl)
    expect(websiteDesignTemplateSource(creative.id)).toContain("{{VERIFIED_PROJECT_NAME}}")

    expect(restaurant.sourceLabel).toContain("Inspo capture")
    expect(restaurant.sourceUrl).toBe("https://chipotle.com")
    expect(restaurant.pattern).toContain("Original adaptation")
    expect(restaurant.inspoCaptureUrl).toMatch(/^https:\/\//)
    expect(websiteDesignTemplateSource(restaurant.id)).toContain("class=\"restaurant-hero\"")
    expect(websiteDesignTemplateSource(restaurant.id)).toContain("{{VERIFIED_MENU_ITEM}}")
    expect(websiteDesignTemplateSource(restaurant.id)).not.toMatch(/made by the kitchen|from our kitchen/i)

    expect(chefCounter.sourceLabel).toContain("Inspo capture")
    expect(chefCounter.sourceUrl).toBe("https://atomixnyc.com")
    expect(websiteDesignTemplateSource(chefCounter.id)).toContain("color-scheme: dark")
    expect(websiteDesignTemplateSource(chefCounter.id)).toContain("class=\"chef-hero\"")

    expect(foodJournal.sourceLabel).toContain("Inspo capture")
    expect(foodJournal.sourceUrl).toBe("https://eater.com")
    expect(websiteDesignTemplateSource(foodJournal.id)).toContain("class=\"journal-grid\"")
    expect(websiteDesignTemplateSource(foodJournal.id)).toContain("{{VERIFIED_FEATURED_STORY_TITLE}}")
    expect(websiteDesignTemplateSource(foodJournal.id)).toContain("<h2>The menu.</h2>")
    expect(websiteDesignTemplateSource(foodJournal.id)).not.toMatch(/\b(?:made|baked|brewed|grown|raised|sourced|prepared|crafted)\s+(?:here|locally|on[- ]site|in[- ]house)\b|\bfrom (?:our|the) kitchen\b/i)
    expect(filterWebsiteDesignTemplates("eater").map(template => template.id)).toContain("food-journal")
    expect(filterWebsiteDesignTemplates("tasting", "Food & hospitality").map(template => template.id)).toContain("chef-counter")
  })

  it("adds community, software, and publication starters with their own useful content structures", () => {
    const nonprofit = websiteDesignTemplate("nonprofit")
    expect(nonprofit.name).toBe("Community & nonprofit")
    expect(nonprofit.sector).toBe("Community & nonprofit")
    expect(nonprofit.sourceUrl).toBe("https://ecologi.com")
    expect(nonprofit.inspoCaptureUrl).toContain("/captures/ecologi-com/full.1440.webp?")
    expect(nonprofit.markup).toContain('class="campaign-hero"')
    expect(nonprofit.markup).toContain('class="campaign-projects"')
    expect(nonprofit.markup).toContain('class="campaign-report"')
    expect(nonprofit.markup).toContain("{{VERIFIED_REPORTING_SOURCE_AND_METHOD}}")
    expect(nonprofit.markup).toContain("{{VERIFIED_PARTICIPATION_NEXT_STEP}}")
    expect(nonprofit.markup).not.toMatch(/donate now|donation processed|projects funded|trees planted|tax.deductible/i)

    const software = websiteDesignTemplate("software")
    expect(software.name).toBe("Software product")
    expect(software.sector).toBe("Software")
    expect(software.sourceUrl).toBe("https://novu.co")
    expect(software.inspoCaptureUrl).toContain("/captures/novu-co/full.1440.webp?")
    expect(software.markup).toContain('class="software-hero"')
    expect(software.markup).toContain('class="software-product"')
    expect(software.markup).toContain("{{VERIFIED_SUPPORTED_PLATFORMS_AND_INTEGRATIONS}}")
    expect(software.markup).toContain("{{VERIFIED_FIRST_PRODUCT_WORKFLOW}}")
    expect(software.markup).not.toMatch(/start for free|trusted by|\d+(?:[.,]\d+)?\s*%|\$\s*\d+/i)

    const publication = websiteDesignTemplate("publication")
    expect(publication.name).toBe("Editorial & publication")
    expect(publication.sector).toBe("Editorial & publishing")
    expect(publication.sourceUrl).toBe("https://propublica.org")
    expect(publication.inspoCaptureUrl).toContain("/captures/propublica-org/full.1440.webp?")
    expect(publication.markup).toContain('class="publication-masthead"')
    expect(publication.markup).toContain('class="publication-lead"')
    expect(publication.markup).toContain('class="publication-stories"')
    expect(publication.markup).toContain("{{VERIFIED_FEATURED_STORY_AUTHOR}}")
    expect(publication.markup).toContain("{{VERIFIED_EDITORIAL_STANDARDS_AND_CORRECTIONS_POLICY}}")
    expect(publication.markup).not.toMatch(/pulitzer|award.winning|subscribe now|newsletter signup/i)
  })

  it("gives each new starter working in-page navigation without pretending to submit or load anything", () => {
    for (const id of ["nonprofit", "software", "publication"] as const) {
      const { markup } = websiteDesignTemplate(id)
      const targets = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
      const links = [...markup.matchAll(/\bhref="([^"]+)"/g)].map(match => match[1])

      expect(new Set(targets).size).toBe(targets.length)
      expect(links.length).toBeGreaterThan(3)
      for (const link of links) {
        expect(link.startsWith("#")).toBe(true)
        expect(targets).toContain(link.slice(1))
      }
      expect(markup).not.toMatch(/<\s*(?:form|button|iframe|object|embed)\b/i)
      expect(markup).not.toMatch(/\son[a-z]+\s*=|javascript\s*:/i)
      expect(markup).toMatch(/role="img" aria-label="[^"]+"/)
    }
  })

  it("provides a complete, attributable responsive starter for every catalog entry", () => {
    expect(websiteDesignTemplates.map(template => template.id)).toEqual(websiteDesignTemplateIds)
    for (const id of websiteDesignTemplateIds) {
      const template = websiteDesignTemplate(id)
      const source = websiteDesignTemplateSource(id)
      expect(template.sourceUrl).toMatch(/^https:\/\//)
      expect(source).toContain(`Visual reference: ${template.sourceLabel}`)
      expect(source).toContain(template.sourceUrl)
      expect(source).toContain(template.markup)
      if (template.inspoCaptureUrl) expect(source).not.toContain(template.inspoCaptureUrl)
      expect(source).toContain("@media (max-width: 640px)")
      expect(source).toContain("{{BUSINESS_NAME}}")
      expect(source).toContain("{{VERIFIED_")
    }
  })

  it("keeps preview markup inert and free of remote assets", () => {
    for (const id of websiteDesignTemplateIds) {
      const source = websiteDesignTemplateSource(id)
      expect(source).not.toMatch(/<\s*script\b/i)
      expect(source).not.toMatch(/\s(?:src|srcset)\s*=/i)
      expect(source).not.toMatch(/@import\s+url\s*\(/i)
      expect(source).not.toMatch(/url\s*\(\s*https?:/i)
    }
  })

  it("filters starters by sector and case-insensitive text across their metadata", () => {
    expect(filterWebsiteDesignTemplates("")).toEqual(websiteDesignTemplates)
    expect(filterWebsiteDesignTemplates("  HOMES  ").map(template => template.id)).toEqual(["property"])
    expect(filterWebsiteDesignTemplates("workshops", "Learning").map(template => template.id)).toEqual(["learning"])
    expect(filterWebsiteDesignTemplates("workshops", "Retail")).toEqual([])
    expect(filterWebsiteDesignTemplates("marquee-hero").map(template => template.id)).toContain("property")
    expect(filterWebsiteDesignTemplates("ecologi", "Community & nonprofit").map(template => template.id)).toEqual(["nonprofit"])
    expect(filterWebsiteDesignTemplates("  NOVU  ", "Software").map(template => template.id)).toEqual(["software"])
    expect(filterWebsiteDesignTemplates("community", "Editorial & publishing").map(template => template.id)).toEqual(["publication"])
    expect(filterWebsiteDesignTemplates("ProPublica", "Community & nonprofit")).toEqual([])
  })
})
