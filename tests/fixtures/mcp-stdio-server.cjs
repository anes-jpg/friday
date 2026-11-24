// Isolated native-test MCP peer; does not touch the network or user files.
const readline = require("node:readline")
let writing = Promise.resolve()
readline.createInterface({input:process.stdin}).on("line", line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  let result
  switch (request.method) {
    case "initialize": result = {protocolVersion:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"stdio-fixture",version:"1"}}; break
    case "tools/list": result = {tools:[{name:"echo",description:"Test tool",inputSchema:{type:"object",properties:{text:{type:"string"}},required:["text"],additionalProperties:false}},{name:"hang",inputSchema:{type:"object"}}]}; break
    case "tools/call": if (request.params.name === "hang") return; result = {content:[{type:"text",text:`${request.params.arguments.text}:${process.env.FRIDAY_MCP_TEST_VALUE}`} ],isError:request.params.arguments.text === "error",_meta:{hostOnly:"retained"}}; break
    case "ping": result = {}; break
    default: result = {}
  }
  const response = JSON.stringify({jsonrpc:"2.0",id:request.id,result}) + "\n"
  // Fragment every response across cancelled receive slices.
  writing = writing.then(async () => {process.stdout.write(response.slice(0,17)); await new Promise(resolve => setTimeout(resolve,80)); process.stdout.write(response.slice(17))})
})
