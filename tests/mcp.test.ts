import { describe, expect, it } from "vitest"
import { parseArgumentList, parseEnvironment, parseRegistry, registryArtworkUrl, registryConfig, useMcp } from "../src/lib/mcp"
import { extensionCatalog } from "../src/lib/extension-catalog"
import { extensionSchema } from "../src/lib/extensions"

describe("MCP marketplace", () => {
  it("preserves official server identity, versions, transports and pagination", () => {
    const page = parseRegistry({ servers: [{ server: {name:"io.test/tools",title:"Toolbox",description:"Test",version:"2",remotes:[{type:"streamable-http",url:"https://example.test/mcp"}]} }],metadata:{nextCursor:"opaque:+/cursor"} })
    expect(page.cursor).toBe("opaque:+/cursor")
    expect(registryConfig(page.servers[0])).toMatchObject({name:"Toolbox",transport:"http",url:"https://example.test/mcp",source:"MCP Registry · io.test/tools",version:"2"})
  })
  it("uses publisher images only from HTTPS public hosts and rejects unsafe icon sources", () => {
    const server = (src: string, mimeType = "image/png") => ({ name:"vendor/server", description:"Catalog item", version:"1", icons:[{src,mimeType}] })
    expect(registryArtworkUrl(server("https://cdn.vendor.example/icon.png"))).toBe("https://cdn.vendor.example/icon.png")
    for (const url of ["http://vendor.example/icon.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "https://user:pass@vendor.example/icon.png", "https://localhost/icon.png", "https://127.0.0.1/icon.png", "https://192.168.1.2/icon.png", "https://[::1]/icon.png"]) expect(registryArtworkUrl(server(url))).toBeNull()
    expect(registryArtworkUrl(server("https://vendor.example/icon.svg", "text/html"))).toBeNull()
  })
  it("never turns registry package metadata into an executable command", () => {
    const page = parseRegistry({servers:[{server:{name:"io.test/local",description:"Test",version:"1",packages:[{registryType:"npm",identifier:"untrusted-package",runtimeArguments:[{value:"--execute-something"}]}]}}],metadata:{}})
    expect(registryConfig(page.servers[0])).toMatchObject({transport:"stdio",program:"",args:[]})
  })
  it("filters inactive listings and rejects malformed pages", () => {
    expect(parseRegistry({servers:[{server:{name:"x",description:"x",version:"1"},_meta:{"io.modelcontextprotocol.registry/official":{status:"deleted"}}}],metadata:{}}).servers).toHaveLength(0)
    expect(() => parseRegistry({servers:[{server:{name:"missing-fields"}}],metadata:{}})).toThrow()
  })
  it("accepts argument arrays without interpreting shell syntax", () => {
    expect(parseArgumentList('["script.js", "a b", "$(not-a-command)"]')).toEqual(["script.js", "a b", "$(not-a-command)"])
    expect(() => parseArgumentList('"node script.js"')).toThrow()
    expect(() => parseEnvironment('{"API-KEY":"x"}')).toThrow()
    expect(parseEnvironment('{"TEST_TOKEN":"example"}')).toEqual({TEST_TOKEN:"example"})
  })
  it("does not fabricate a native connection in browser preview", async () => {
    await expect(useMcp.getState().save(registryConfig(),null)).rejects.toThrow(/Windows/)
    expect(useMcp.getState().servers).toEqual([])
  })
  it("ships valid disabled skills and command plugins", () => {
    for (const item of extensionCatalog) { expect(extensionSchema.parse(item).enabled).toBe(false) }
    expect(extensionCatalog.find(p => p.id === "mcp-toolkit")?.commands[0].tool).toBe("mcp.tools")
  })
})
