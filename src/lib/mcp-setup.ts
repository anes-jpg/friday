import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import type { RegistryServer } from "./mcp"

const runtimeSchema = z.object({kind:z.enum(["npm", "pypi"]), program:z.string(), packageRunner:z.string().nullable()})
export type McpRuntime = z.infer<typeof runtimeSchema>
export async function discoverMcpRuntimes(): Promise<McpRuntime[]> {
  if (!isDesktop) return []
  return z.array(runtimeSchema).parse(await invokeCommand("mcp_runtime_inventory"))
}

export function packageRecipe(entry: NonNullable<RegistryServer["packages"]>[number], runtime: McpRuntime, command: string) {
  const version = entry.version || ""
  // Only an exact registry package and version are accepted, never URLs, paths or flags.
  const npmName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
  const pythonName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
  if (entry.registryType !== runtime.kind || !(runtime.kind === "npm" ? npmName : pythonName).test(entry.identifier)) throw new Error("This package needs manual setup. Only named npm or PyPI packages are supported.")
  if (!/^\d+(?:\.\d+){1,3}(?:[-+a-zA-Z0-9.]+)?$/.test(version)) throw new Error("Choose a published, exact package version before preparing setup.")
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(command)) throw new Error("Enter the package’s executable name from its documentation.")
  if (runtime.kind === "npm") {
    if (!runtime.packageRunner) throw new Error("This Node installation has no npm. Install Node with npm, then check again.")
    return {program:runtime.program, args:[runtime.packageRunner, "exec", "--yes", `--package=${entry.identifier}@${version}`, "--", command]}
  }
  return {program:runtime.program, args:["tool", "run", "--isolated", "--from", `${entry.identifier}==${version}`, "--", command]}
}

export const oauthStatusSchema = z.object({
  attemptId:z.string().nullable().optional(),
  state:z.enum(["idle", "discovering", "authorizing", "authorized", "error"]),
  authorizationUrl:z.string().nullable(), issuer:z.string().nullable(), scopes:z.array(z.string()), error:z.string().nullable(),
})
export type McpOAuthStatus = z.infer<typeof oauthStatusSchema>
export async function readMcpOAuth(id: string) { return oauthStatusSchema.parse(await invokeCommand("mcp_oauth_status", {id})) }
