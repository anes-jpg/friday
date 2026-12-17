import { BookOpen, BriefcaseBusiness, Code2, FolderOpen, LayoutDashboard, Palette, StickyNote, Wrench, type LucideIcon } from "lucide-react"
import { defaultProjectIcon, type FolderColorId, type ProjectIconId, type WorkspaceProject } from "@/lib/projects"
import "@/styles/project-identity.css"

const iconOptions: ReadonlyArray<{ id: ProjectIconId; label: string; icon: LucideIcon }> = [
  { id: "folder", label: "Folder", icon: FolderOpen },
  { id: "code", label: "Code", icon: Code2 },
  { id: "research", label: "Research", icon: BookOpen },
  { id: "design", label: "Design", icon: Palette },
  { id: "clients", label: "Clients", icon: BriefcaseBusiness },
  { id: "website", label: "Website", icon: Wrench },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "operations", label: "Operations", icon: LayoutDashboard },
]

const colorOptions: ReadonlyArray<{ id: FolderColorId; label: string }> = [
  { id: "auto", label: "Match type" },
  { id: "slate", label: "Slate" },
  { id: "cyan", label: "Cyan" },
  { id: "blue", label: "Blue" },
  { id: "amber", label: "Amber" },
  { id: "coral", label: "Coral" },
]

export function ProjectIconGlyph({ icon, kind, size = 20 }: { icon?: ProjectIconId; kind: WorkspaceProject["kind"]; size?: number }) {
  const selected = icon || defaultProjectIcon(kind)
  const Glyph = iconOptions.find(option => option.id === selected)?.icon || FolderOpen
  return <Glyph size={size} strokeWidth={1.8} aria-hidden="true" />
}

export function ProjectMark({ icon, color, kind, className = "", size = 20 }: { icon?: ProjectIconId; color?: FolderColorId; kind: WorkspaceProject["kind"]; className?: string; size?: number }) {
  const selected = icon || defaultProjectIcon(kind)
  return <span className={`project-mark ${className}`} data-project-icon={selected} data-folder-color={color || "auto"} data-kind={kind} aria-hidden="true">
    <ProjectIconGlyph icon={selected} kind={kind} size={size} />
  </span>
}

export function ProjectIdentityPicker({ icon, color, onIconChange, onColorChange, disabled = false }: {
  icon: ProjectIconId
  color: FolderColorId
  onIconChange: (value: ProjectIconId) => void
  onColorChange: (value: FolderColorId) => void
  disabled?: boolean
}) {
  return <div className="project-identity-picker">
    <fieldset className="project-icon-picker" disabled={disabled}>
      <legend>Project icon</legend>
      <div className="project-icon-options">
        {iconOptions.map(option => {
          const Icon = option.icon
          return <label key={option.id} data-selected={icon === option.id}>
            <input type="radio" name="project-icon" value={option.id} aria-label={option.label} checked={icon === option.id} onChange={() => onIconChange(option.id)} />
            <span><Icon size={18} strokeWidth={1.8} aria-hidden="true" /><small>{option.label}</small></span>
          </label>
        })}
      </div>
    </fieldset>
    <fieldset className="project-folder-color-picker" disabled={disabled}>
      <legend>Folder color</legend>
      <div className="project-folder-color-options">
        {colorOptions.map(option => <label key={option.id} data-selected={color === option.id}>
          <input type="radio" name="folder-color" value={option.id} aria-label={option.label} checked={color === option.id} onChange={() => onColorChange(option.id)} />
          <span className="project-folder-color-swatch" data-folder-color={option.id} aria-hidden="true" />
          <small>{option.label}</small>
        </label>)}
      </div>
    </fieldset>
  </div>
}
