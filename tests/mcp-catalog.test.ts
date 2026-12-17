import { describe, expect, it } from "vitest"
import { filterMcpCatalog, identifyMcpPreset, mcpCatalog, mcpPresetConfig } from "../src/lib/mcp-catalog"
import { mcpServerSchema, parseMcpHeaders } from "../src/lib/mcp"
describe("authentic MCP catalog",()=>{
  it("contains distinct vendor-owned HTTPS endpoints with real setup requirements",()=>{
    expect(mcpCatalog.length).toBeGreaterThanOrEqual(42)
    expect(new Set(mcpCatalog.map(entry=>entry.id)).size).toBe(mcpCatalog.length)
    for(const entry of mcpCatalog){expect(new URL(entry.url).protocol).toBe("https:");expect(new URL(entry.docs).protocol).toBe("https:");expect(entry.requirements.length).toBeGreaterThan(0)}
    expect(mcpCatalog.find(entry=>entry.id==="github")?.auth).toBe("bearer")
    expect(mcpCatalog.find(entry=>entry.id==="vercel")?.requirements.join(" ")).toContain("client-ID")
    expect(mcpCatalog.map(entry=>entry.id)).toEqual(expect.arrayContaining(["google-gmail","google-drive","slack","dropbox","asana","atlassian","miro","airtable","zapier","hubspot","microsoft-learn","gitlab","monday","clickup","intercom","box","exa","huggingface","grafana-cloud","clerk","neon"]))
  })
  it("filters meaningfully and creates only configuration, with no implied connection",()=>{
    expect(filterMcpCatalog("database","Development").map(entry=>entry.id)).toContain("supabase")
    expect(filterMcpCatalog("design","Business")).toEqual([])
    const config=mcpPresetConfig(mcpCatalog.find(entry=>entry.id==="github")!);expect(config.url).toBe("https://api.githubcopilot.com/mcp/");expect(config).not.toHaveProperty("status")
    expect(identifyMcpPreset("https://mcp.context7.com/mcp")?.id).toBe("context7")
    expect(identifyMcpPreset("https://mcp.context7.com.evil.test/mcp")).toBeUndefined()
    expect(identifyMcpPreset("https://mcp.neon.tech/mcp?readonly=true")?.id).toBe("neon")
    expect(mcpPresetConfig(mcpCatalog.find(entry=>entry.id==="neon")!).url).toContain("readonly=true")
  })
  it("retains protocol metadata without treating server annotations as permission",()=>{
    const parsed=mcpServerSchema.parse({config:mcpPresetConfig(mcpCatalog[0]),hasCredentials:false,status:{state:"connected",sessionId:"session",error:null,serverVersion:"1",protocolVersion:"2025-06-18",capabilities:{tools:{}},tools:[{name:"sample",title:"Sample",inputSchema:{type:"object"},outputSchema:{type:"object"},annotations:{readOnlyHint:true},icons:[{src:"https://vendor.test/icon.svg"}],_meta:{source:"server"},execution:{taskSupport:"optional"}}],resources:[{name:"Readme",uri:"file:///readme",mimeType:"text/plain"}],resourceTemplates:[{name:"Item",uriTemplate:"docs://{item}"}],prompts:[{name:"Draft",arguments:[{name:"topic",required:true}]}]}})
    expect(parsed.status.tools[0].title).toBe("Sample");expect(parsed.status.tools[0].execution).toEqual({taskSupport:"optional"});expect(parsed.status.resources?.[0].uri).toBe("file:///readme");expect(parsed.status.prompts?.[0].arguments?.[0].required).toBe(true)
  })
  it("keeps custom headers separate from routing and authorization headers",()=>{
    expect(parseMcpHeaders('{"X-Api-Key":"private"}')).toEqual({"X-Api-Key":"private"})
    for(const name of ["Authorization","Host","Accept","MCP-Session-Id","Content-Length","Proxy-Authorization","X-Forwarded-For"] )expect(()=>parseMcpHeaders(JSON.stringify({[name]:"bad"}))).toThrow("reserved")
    expect(()=>parseMcpHeaders('{"X-Key":"bad\\nvalue"}')).toThrow("control")
    expect(()=>parseMcpHeaders('{"X-Key":"a","x-key":"b"}')).toThrow("unique")
  })
})
