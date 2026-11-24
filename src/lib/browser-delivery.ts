import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import type { ServiceCheck } from "./service-workspace"

const browserSchema=z.object({label:z.string().regex(/^browser-session-[a-f0-9-]{36}$/i),url:z.string().url(),title:z.string()})
const auditSchema=z.object({label:z.string(),url:z.string().url(),title:z.string(),width:z.number().int().positive(),height:z.number().int().positive(),scanned:z.number().int().min(0).max(10000),truncated:z.boolean(),checks:z.array(z.object({title:z.string().max(240),status:z.enum(["pass","fail"]),evidence:z.string().max(4000)})).length(7),limits:z.string().max(4000)})
export type DeliveryBrowser=z.infer<typeof browserSchema>
export async function deliveryBrowsers():Promise<DeliveryBrowser[]> {
  if(!isDesktop)throw new Error("Open the Windows app to inspect a real browser page.")
  return z.array(browserSchema).max(6).parse(await invokeCommand("list_browser_sessions"))
}
export async function openDeliveryBrowser(url:string):Promise<string> {
  if(!isDesktop)throw new Error("Open the Windows app to launch a delivery browser.")
  const parsed=new URL(url)
  if(!["http:","https:"].includes(parsed.protocol)||parsed.username||parsed.password)throw new Error("Enter an HTTP or HTTPS address without credentials.")
  return invokeCommand<string>("open_browser_session",{url:parsed.href})
}
export async function resizeDeliveryBrowser(label:string,width:number,height:number) {
  if(!isDesktop)throw new Error("Browser sizing requires the Windows app.")
  await invokeCommand("resize_browser_delivery",{label,width,height})
}
export async function inspectDeliveryBrowser(browser:DeliveryBrowser,revision:number):Promise<ServiceCheck[]> {
  if(!isDesktop)throw new Error("Browser checks require the Windows app.")
  const audit=auditSchema.parse(await invokeCommand("audit_browser_delivery",{label:browser.label,expectedUrl:browser.url}))
  if(audit.url!==browser.url||audit.label!==browser.label)throw new Error("The browser changed during inspection.")
  const checkedAt=new Date().toISOString()
  return audit.checks.map(check=>({id:crypto.randomUUID(),title:check.title,page:audit.url,viewport:`${audit.width} × ${audit.height}`,revision,status:audit.truncated&&check.status==="pass"?"not-tested":check.status,method:"browser",evidence:`${check.evidence}\n${audit.truncated?"Inspection stopped at 10,000 elements; passing results are incomplete. ":""}${audit.limits}`,checkedAt}))
}
