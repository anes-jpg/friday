import { describe, expect, it } from "vitest"
import { packageRecipe } from "../src/lib/mcp-setup"

describe("guided MCP package recipes",()=>{
  const node={kind:"npm" as const,program:"C:\\Program Files\\nodejs\\node.exe",packageRunner:"C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"}
  it("keeps spaced executable paths and package arguments separate",()=>{
    expect(packageRecipe({registryType:"npm",identifier:"@example/server",version:"1.2.3"},node,"example-mcp")).toEqual({program:node.program,args:[node.packageRunner,"exec","--yes","--package=@example/server@1.2.3","--","example-mcp"]})
  })
  it("creates a version-pinned isolated PyPI launch",()=>{
    expect(packageRecipe({registryType:"pypi",identifier:"example-mcp",version:"2.0.0"},{kind:"pypi",program:"uv.exe",packageRunner:null},"example-mcp").args).toEqual(["tool","run","--isolated","--from","example-mcp==2.0.0","--","example-mcp"])
  })
  it("rejects URLs, version ranges, executable flags and missing npm",()=>{
    for(const identifier of ["https://bad.test/pkg","../local","--registry=bad","name;calc"]){expect(()=>packageRecipe({registryType:"npm",identifier,version:"1.2.3"},node,"server")).toThrow()}
    for(const version of ["latest","^1.2.3","1.2.3 --script","1.2.3/../../"]){expect(()=>packageRecipe({registryType:"npm",identifier:"server",version},node,"server")).toThrow()}
    expect(()=>packageRecipe({registryType:"npm",identifier:"server",version:"1.2.3"},node,"--eval")).toThrow()
    expect(()=>packageRecipe({registryType:"npm",identifier:"server",version:"1.2.3"},{...node,packageRunner:null},"server")).toThrow()
  })
})
