import type { IdentityRecipe } from "./brand-identity-kit"

type LayoutSelection = Pick<IdentityRecipe, "layoutVersion" | "direction">
type LayoutEditKey = keyof NonNullable<IdentityRecipe["canvasEditArchive"]>

/** Classic directions share geometry; each new direction owns its composition edits. */
export function identityLayoutEditKey(recipe: LayoutSelection): LayoutEditKey {
  return recipe.layoutVersion === "directional" ? `directional-${recipe.direction}` : "classic"
}

/** Move edits with their layout, so a different composition never inherits stale targets. */
export function switchIdentityLayout(recipe: IdentityRecipe, target: Partial<LayoutSelection>): IdentityRecipe {
  const next = { ...recipe, layoutVersion: target.layoutVersion ?? recipe.layoutVersion, direction: target.direction ?? recipe.direction }
  if (next.layoutVersion === recipe.layoutVersion && next.direction === recipe.direction) return recipe
  const previousKey = identityLayoutEditKey(recipe), nextKey = identityLayoutEditKey(next)
  if (previousKey === nextKey) return next

  const archive = { ...recipe.canvasEditArchive }, restored = archive[nextKey]
  if (recipe.canvasEdits === undefined) delete archive[previousKey]
  else archive[previousKey] = recipe.canvasEdits
  delete archive[nextKey]

  if (restored === undefined) delete next.canvasEdits
  else next.canvasEdits = restored
  if (Object.keys(archive).length) next.canvasEditArchive = archive
  else delete next.canvasEditArchive
  return next
}
