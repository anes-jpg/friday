import { useProjects } from "./projects"
import { useDailyWork } from "./daily-work"
import { useFriday } from "./store"

/** Hydration may finish after the user has already opened an app. Respect that choice. */
export async function restoreLaunchView(disposed: () => boolean): Promise<void> {
  let navigated = false
  const unsubscribe = useFriday.subscribe((current, previous) => { if (current.tab !== previous.tab) navigated = true })
  try {
    await useProjects.getState().hydrate()
    await useDailyWork.getState().hydrate()
    if (disposed() || !useDailyWork.getState().ready) return
    const saved = useDailyWork.getState().preferences
    if (!navigated) {
      sessionStorage.setItem("friday-work-view", saved.restoreView ? saved.previousWorkView : "today")
      useFriday.getState().setTab(saved.restoreView ? saved.previousView : "home")
    }
    useDailyWork.setState({ launchReady: true })
  } finally { unsubscribe() }
}
