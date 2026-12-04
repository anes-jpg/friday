import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { WorkspaceSearchFeedback } from "../src/components/work/WorkspaceSearch"

describe("workspace search feedback", () => {
  it("shows a search error without claiming there were no matches", () => {
    const html = renderToStaticMarkup(<WorkspaceSearchFeedback query="design" hasResults={false} isFetching={false} error="Workspace database unavailable." />)
    expect(html).toContain('role="alert"')
    expect(html).toContain("Workspace database unavailable.")
    expect(html).not.toContain("No matching saved records.")
  })

  it("shows the empty state only when there is no error and no result", () => {
    const html = renderToStaticMarkup(<WorkspaceSearchFeedback query="missing" hasResults={false} isFetching={false} />)
    expect(html).toContain("No matching saved records.")
    expect(html).not.toContain('role="alert"')
  })
})
