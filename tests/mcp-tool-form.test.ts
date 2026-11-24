import { describe, expect, it } from "vitest"
import { mcpFormFields, parseMcpArguments, updateMcpArgument } from "../src/lib/mcp-tool-form"
const schema = {type:"object",properties:{recipient:{type:"string",title:"Recipient",minLength:3},subject:{type:"string"},body:{type:"string"},count:{type:"integer",minimum:1},enabled:{type:"boolean"},mode:{type:"string",enum:["draft","send"]}},required:["recipient","subject","body"],additionalProperties:false}
describe("MCP schema-backed drafts",()=>{
  it("uses only the discovered fields and retains edited email content",()=>{
    const fields=mcpFormFields(schema)!
    let text=JSON.stringify({recipient:"someone@example.com",subject:"Hello",body:"Old body"})
    text=updateMcpArgument(text,fields.find(field=>field.name==="body")!,"Edited message\nSecond line")
    expect(parseMcpArguments(text,schema)).toEqual({recipient:"someone@example.com",subject:"Hello",body:"Edited message\nSecond line"})
    expect(fields.map(field=>field.name)).toEqual(Object.keys(schema.properties))
  })
  it("requires explicit values without applying server defaults or inventing arguments",()=>{
    expect(()=>parseMcpArguments("{}",schema)).toThrow("Recipient is required")
    expect(()=>parseMcpArguments('{"recipient":"ok","subject":"x","body":"x"}',schema)).toThrow("length limit")
    expect(()=>parseMcpArguments('{"recipient":"email","subject":"x","body":"x","count":1.5}',schema)).toThrow("integer")
    expect(()=>parseMcpArguments('{"recipient":"email","subject":"x","body":"x","mode":"delete"}',schema)).toThrow("allowed value")
    expect(()=>parseMcpArguments('{"recipient":"email","subject":"x","body":"x","extra":true}',schema)).toThrow("not in this tool")
  })
  it("keeps complex schemas as exact JSON instead of dropping their fields",()=>{
    for(const complex of [{...schema,oneOf:[{}]},{type:"object",properties:{to:{type:"array",items:{type:"string"}}}},{type:"object",properties:{secret:{type:"string",pattern:".*"}}},{type:"object",properties:{value:{$ref:"#/$defs/value"}}}])expect(mcpFormFields(complex)).toBeNull()
    const complex={type:"object",properties:{to:{type:"array",items:{type:"string"}}}}
    expect(parseMcpArguments('{"to":["exact@example.com"]}',complex)).toEqual({to:["exact@example.com"]})
  })
  it("rejects non-object JSON and oversized arguments",()=>{
    for(const invalid of ["[]","null","true"] )expect(()=>parseMcpArguments(invalid,schema)).toThrow("JSON object")
    expect(()=>parseMcpArguments(" ".repeat(250001),schema)).toThrow("250 KB")
  })
  it("uses Unicode character counts for JSON Schema string limits",()=>{
    expect(parseMcpArguments('{"name":"🙂"}',{type:"object",properties:{name:{type:"string",maxLength:1}}})).toEqual({name:"🙂"})
  })
})
