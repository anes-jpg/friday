import type { enabledExtensionSurfaces } from "@/lib/extensions"

type SurfaceContributions = ReturnType<typeof enabledExtensionSurfaces>

/** Shared text-only presentation. Package text never becomes markup or actions. */
export function ExtensionSurfaceCards({ cards, label }: { cards: SurfaceContributions; label: string }) {
  if (!cards.length) return null
  return <section className="extension-surface-cards" aria-label={label}>
    {cards.map(({ packageId, packageName, surface }) => <article className="extension-surface-preview" data-tone={surface.tone} data-package-id={packageId} data-surface-id={surface.id} key={packageId + ":" + surface.id}>
      <span>{packageName} · {surface.kind}</span>
      <strong>{surface.title}</strong>
      <p>{surface.body}</p>
    </article>)}
  </section>
}
