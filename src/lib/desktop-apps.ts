import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

export const desktopAppsSchema = z.array(z.object({ name: z.string().min(1).max(512), appId: z.string().min(1).max(2048) }).strict()).max(4096)
export type DesktopApp = z.infer<typeof desktopAppsSchema>[number]
export const desktopWindowsSchema = z.array(z.object({
  hwnd: z.number(), title: z.string(), process_name: z.string(), pid: z.number().int().nonnegative(), is_active: z.boolean(),
})).max(4096)
export type DesktopWindow = z.infer<typeof desktopWindowsSchema>[number]

export async function readDesktopApps() {
  if (!isDesktop) throw new Error("Installed apps are available in the Windows app.")
  const results = await Promise.allSettled([invokeCommand<unknown>("desktop_app_inventory"), invokeCommand<unknown>("list_windows")])
  const apps = results[0].status === "fulfilled" ? desktopAppsSchema.safeParse(results[0].value) : null
  const windows = results[1].status === "fulfilled" ? desktopWindowsSchema.safeParse(results[1].value) : null
  const appError = results[0].status === "rejected" ? String(results[0].reason) : apps && !apps.success ? "Windows returned an invalid app inventory. Refresh to read it again." : null
  const windowError = results[1].status === "rejected" ? String(results[1].reason) : windows && !windows.success ? "Windows returned an invalid window inventory. Refresh to read it again." : null
  return {
    apps: apps?.success ? apps.data : null,
    windows: windows?.success ? windows.data : null,
    errors: [...(appError ? [`Installed apps: ${appError}`] : []), ...(windowError ? [`Open windows: ${windowError}`] : [])],
  }
}
