import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Commit } from "../src/components/ui/commit"
import { IllosKnowledgeSources } from "../src/components/ui/illos-knowledge-sources"

describe("supplied review and knowledge components", () => {
  it("exposes actual grouped file counts and selection without inventing a commit action", () => {
    const output = renderToStaticMarkup(<Commit files={[{ path: "src/launch.tsx", additions: 8, deletions: 2 }, { path: "README.md", additions: 1, deletions: 1 }]} selectedPath="src/launch.tsx" onSelectFile={() => undefined} onOpen={() => undefined} />)
    expect(output).toContain("2 changed files")
    expect(output).toContain('aria-label="9 additions"')
    expect(output).toContain('aria-label="3 deletions"')
    expect(output).toContain('aria-pressed="true"')
    expect(output).toContain("Open diff")
    expect(output).not.toContain("Commit changes")
  })
  it("uses current controlled source counts and preserves the static illustration without fake connectors", () => {
    const source = { id: "notes", name: "Project notes", detail: "Saved decisions", kind: "docs" as const, status: "ready" as const, documents: 2 }
    const initial = renderToStaticMarkup(<IllosKnowledgeSources sources={[source]} />)
    const updated = renderToStaticMarkup(<IllosKnowledgeSources sources={[{ ...source, documents: 5 }]} />)
    expect(initial).toContain("2 saved sources")
    expect(updated).toContain("5 saved sources")
    expect(updated).toContain('viewBox="0 0 720 460"')
    expect(updated).not.toMatch(/Help center|Support inbox|Sync all|Connect|<canvas|<metadata|style=/)
  })
})
