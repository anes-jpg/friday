import { describe, expect, it } from "vitest"
import { captureOpenDesignProjectBinding, openDesignConfig, openDesignInspectionBinding } from "../src/lib/open-design"
import { parseOpenMotionCreatedProject } from "../src/lib/open-motion"

const designConnection = openDesignConfig("open-design-test", "C:\\Program Files\\nodejs\\node.exe", "C:\\OpenDesign\\apps\\daemon\\bin\\od.mjs")

describe("folder creative studio receipts", () => {
  it("links Open Design only from a project receipt with origins captured from that same connection", () => {
    const inspection = openDesignInspectionBinding(designConnection, { projectId: "friday-folder", expectedProjectRoot: "C:\\Work\\folder" }, "design-project")
    expect(inspection.daemonOrigin).toBe("http://127.0.0.1:7456")

    const receipt = { structuredContent: {
      id: "design-project", name: "Folder landing page", workspaceId: "workspace-one",
      previewUrl: "http://127.0.0.1:7456/projects/design-project/index.html",
      studioUrl: "http://127.0.0.1:65321/projects/design-project",
    } }
    const { binding, result } = captureOpenDesignProjectBinding(receipt, designConnection, { projectId: "friday-folder", expectedProjectRoot: "C:\\Work\\folder" }, "design-project")

    expect(result.name).toBe("Folder landing page")
    expect(binding).toMatchObject({
      projectId: "friday-folder", expectedProjectRoot: "C:\\Work\\folder", externalProjectId: "design-project",
      connectionId: designConnection.id, daemonOrigin: "http://127.0.0.1:7456", webOrigin: "http://127.0.0.1:65321",
      externalWorkspaceId: "workspace-one",
    })
  })

  it("rejects an Open Design preview outside the captured local daemon origin", () => {
    const receipt = { structuredContent: {
      id: "design-project", name: "Folder landing page",
      previewUrl: "https://example.invalid/project.html",
    } }
    expect(() => captureOpenDesignProjectBinding(receipt, designConnection, { projectId: "friday-folder" }, "design-project")).toThrow(/captured daemon origin/)
  })

  it("recovers the exact OpenMotion project identity from its structured creation receipt", () => {
    expect(parseOpenMotionCreatedProject({ structuredContent: {
      projectId: "project", sessionId: "project", title: "Launch reel", revision: "a".repeat(64),
      versionId: "version-one", versionNumber: 1, replayed: false,
    } })).toMatchObject({ projectId: "project", title: "Launch reel" })
  })

  it("keeps malformed or refused OpenMotion creation receipts out of project linking", () => {
    expect(() => parseOpenMotionCreatedProject({ isError: true, structuredContent: { message: "denied" } })).toThrow()
    expect(() => parseOpenMotionCreatedProject({ structuredContent: { projectId: "another-shape" } })).toThrow()
  })
})
