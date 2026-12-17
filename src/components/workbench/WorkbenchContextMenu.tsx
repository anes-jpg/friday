import { Fragment, useEffect, useRef, useState } from "react"
import { ContextMenu as ContextMenuPrimitive } from "radix-ui"
import type { WorkbenchDocument } from "@/lib/workbench"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  ChevronRight,
  Command,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers2,
  LayoutPanelLeft,
  MessageCircle,
  PanelLeft,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  TextQuote,
  X,
  type LucideIcon,
} from "lucide-react"
import "@/styles/workbench-context-menu.css"

export type WorkbenchContextTargetKind = "workspace" | "selection" | "file" | "folder" | "document"

export type WorkbenchContextTarget = {
  kind: WorkbenchContextTargetKind
  name?: string
  path?: string
  rootPath?: string
  projectId?: string
  documentId?: string
  selection?: string
  pinned?: boolean
  documentKind?: WorkbenchDocument["kind"]
  mode?: "home" | "work" | "overview"
  explorerOpen?: boolean
}

export type WorkbenchContextActionId =
  | "open-files"
  | "quick-open"
  | "open-commands"
  | "new-capture"
  | "toggle-explorer"
  | "show-ai-work"
  | "split-side-by-side"
  | "split-top-bottom"
  | "save-layout"
  | "restore-layout"
  | "reopen-tab"
  | "new-project"
  | "refresh-project"
  | "open-file"
  | "attach-file"
  | "file.move-file"
  | "copy-path"
  | "new-file"
  | "new-folder"
  | "copy-selection"
  | "capture-selection"
  | "use-selection-in-chat"
  | "activate-tab"
  | "attach-document"
  | "download-copy"
  | "pin-tab"
  | "unpin-tab"
  | "move-main"
  | "move-side"
  | "close-tab"

export type WorkbenchContextAction = {
  action: WorkbenchContextActionId
  target: WorkbenchContextTarget
}

type WorkbenchContextMenuProps = {
  enabled: boolean
  onAction: (action: WorkbenchContextAction) => void
}

type MenuEntry = {
  action: WorkbenchContextActionId
  label: string
  icon: LucideIcon
  shortcut?: string
  disabled?: boolean
  destructive?: boolean
}

type MenuGroup = MenuEntry[]

const targetKinds = new Set<WorkbenchContextTargetKind>(["workspace", "selection", "file", "folder", "document"])
const editableSurfaceSelector = [
  "input",
  "textarea",
  "select",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='textbox']",
  ".monaco-editor",
  ".cm-editor",
  ".CodeMirror",
  "[data-code-editor]",
  "[data-editor-surface]",
  "[data-friday-editor]",
].join(",")

const kindDetails: Record<WorkbenchContextTargetKind, { label: string; icon: LucideIcon }> = {
  workspace: { label: "Workspace", icon: Layers2 },
  selection: { label: "Selected text", icon: TextQuote },
  file: { label: "Project file", icon: FileText },
  folder: { label: "Project folder", icon: Folder },
  document: { label: "Open document", icon: FileText },
}

function readContextTarget(element: HTMLElement): WorkbenchContextTarget | null {
  const kind = element.dataset.fridayContextKind
  if (!kind || !targetKinds.has(kind as WorkbenchContextTargetKind)) return null

  const target: WorkbenchContextTarget = {
    kind: kind as WorkbenchContextTargetKind,
    name: element.dataset.fridayContextName || undefined,
    path: element.dataset.fridayContextPath || undefined,
    rootPath: element.dataset.fridayContextRootPath || undefined,
    projectId: element.dataset.fridayContextProjectId || undefined,
    documentId: element.dataset.fridayContextDocumentId || undefined,
    documentKind: element.dataset.fridayContextDocumentKind as WorkbenchDocument["kind"] | undefined,
    mode: element.dataset.fridayContextMode === "home" || element.dataset.fridayContextMode === "overview"
      ? element.dataset.fridayContextMode
      : element.dataset.fridayContextMode === "work" ? "work" : undefined,
    explorerOpen: element.dataset.fridayContextExplorerOpen === "true",
  }

  target.selection = window.getSelection()?.toString().trim() || undefined
  if (target.kind === "document") {
    target.pinned = element.dataset.fridayContextPinned === "true"
  }
  return target
}

function displayName(target: WorkbenchContextTarget): string {
  if (target.name?.trim()) return target.name.trim()
  if (target.path) return target.path.split(/[\\/]/).filter(Boolean).at(-1) || target.path
  if (target.kind === "selection") return target.selection?.trim() ? "Selected text" : "No text selected"
  return kindDetails[target.kind].label
}

function hasSelection(target: WorkbenchContextTarget): boolean {
  return Boolean(target.selection?.trim())
}

function menuGroupsFor(target: WorkbenchContextTarget): MenuGroup[] {
  const hasPath = Boolean(target.path)
  const hasProject = Boolean(target.projectId)
  const canEditProject = hasPath && hasProject
  const selectionActions: MenuGroup[] = hasSelection(target)
    ? [
        [{ action: "copy-selection", label: "Copy selection", icon: Copy, shortcut: "Ctrl+C" }],
        [
          { action: "capture-selection", label: "Save as a capture", icon: Camera },
          { action: "use-selection-in-chat", label: "Use in chat", icon: MessageCircle },
        ],
      ]
    : []

  switch (target.kind) {
    case "workspace": {
      const paneActions: MenuGroup = target.mode === "work"
        ? [
            { action: "split-side-by-side", label: "Split side by side", icon: LayoutPanelLeft },
            { action: "split-top-bottom", label: "Split top and bottom", icon: ArrowDown },
          ]
        : []
      const savedLayoutActions: MenuGroup = target.mode === "work"
        ? [
            { action: "save-layout", label: "Save workspace layout", icon: Save },
            { action: "restore-layout", label: "Restore workspace layout", icon: RotateCcw },
            { action: "reopen-tab", label: "Reopen closed tab", icon: RotateCcw },
          ]
        : [{ action: "reopen-tab", label: "Reopen closed tab", icon: RotateCcw }]
      const createProjectFileActions: MenuEntry[] = target.mode === "work"
        ? [
            { action: "new-file", label: "New file…", icon: FilePlus2, disabled: !target.rootPath },
            { action: "new-folder", label: "New folder…", icon: FolderPlus, disabled: !target.rootPath },
          ]
        : []
      const refreshProjectActions: MenuEntry[] = target.mode === "work"
        ? [{ action: "refresh-project", label: "Refresh project files", icon: RefreshCw, disabled: !hasProject }]
        : []
      return [...selectionActions,
        [
          { action: "new-project", label: "New project", icon: FolderPlus },
          { action: "new-capture", label: "New capture", icon: Camera },
          ...createProjectFileActions,
        ],
        [
          { action: "open-files", label: "Open files…", icon: FolderOpen },
          { action: "quick-open", label: "Quick open", icon: Search, shortcut: "Ctrl+P" },
          { action: "open-commands", label: "Workspace commands", icon: Command },
          { action: "show-ai-work", label: "Show AI work", icon: Bot },
          ...refreshProjectActions,
        ],
        [
          { action: "toggle-explorer", label: target.explorerOpen ? "Hide project explorer" : "Show project explorer", icon: PanelLeft },
          ...paneActions,
        ],
        savedLayoutActions,
      ]
    }
    case "file":
      return [...selectionActions,
        [
          { action: "open-file", label: "Open file", icon: FileText, disabled: !hasPath },
          { action: "attach-file", label: "Attach to next chat", icon: MessageCircle, disabled: !hasPath },
          { action: "file.move-file", label: "Move or rename file…", icon: ArrowRight, disabled: !canEditProject },
        ],
        [{ action: "copy-path", label: "Copy path", icon: Copy, disabled: !hasPath }],
      ]
    case "folder":
      return [...selectionActions,
        [
          { action: "new-file", label: "Create file here…", icon: FilePlus2, disabled: !canEditProject },
          { action: "new-folder", label: "Create folder here…", icon: FolderPlus, disabled: !canEditProject },
        ],
        [{ action: "copy-path", label: "Copy folder path", icon: Copy, disabled: !hasPath }],
      ]
    case "selection":
      return selectionActions.length
        ? selectionActions
        : [[{ action: "copy-selection", label: "Copy selection", icon: Copy, shortcut: "Ctrl+C", disabled: true }]]
    case "document":
      return [...selectionActions,
        [{ action: "activate-tab", label: "Activate tab", icon: FileText, disabled: !target.documentId }],
        [
          { action: "attach-document", label: "Attach to next chat", icon: MessageCircle, disabled: !target.documentId },
          { action: "copy-path", label: "Copy path", icon: Copy, disabled: !hasPath },
          ...(target.documentKind === "image" || target.documentKind === "pdf"
            ? []
            : [{ action: "download-copy" as const, label: "Download a copy", icon: Download, disabled: !target.documentId }]),
        ],
        [
          {
            action: target.pinned ? "unpin-tab" : "pin-tab",
            label: target.pinned ? "Unpin tab" : "Pin tab",
            icon: target.pinned ? PinOff : Pin,
            disabled: !target.documentId,
          },
        ],
        [{ action: "close-tab", label: "Close tab", icon: X, disabled: !target.documentId }],
      ]
  }
}

function isEditingSurface(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(editableSurfaceSelector))
}

export function WorkbenchContextMenu({ enabled, onAction }: WorkbenchContextMenuProps) {
  const trigger = useRef<HTMLSpanElement>(null)
  const focusReturn = useRef<HTMLElement | null>(null)
  const [contextTarget, setContextTarget] = useState<WorkbenchContextTarget | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!enabled) {
      setOpen(false)
      return
    }

    const openAt = (targetElement: HTMLElement, x: number, y: number) => {
      const resolved = readContextTarget(targetElement)
      if (!resolved || !trigger.current) return
      const active = document.activeElement
      const focusableTarget = targetElement.closest<HTMLElement>("button,a,[tabindex]:not([tabindex='-1'])")
      focusReturn.current = focusableTarget || (active instanceof HTMLElement ? active : null)
      setContextTarget(resolved)
      trigger.current.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 2,
        buttons: 0,
        clientX: x,
        clientY: y,
      }))
    }

    const handleContextMenu = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      if (trigger.current?.contains(event.target)) return
      if (isEditingSurface(event.target)) return
      const contextElement = event.target.closest<HTMLElement>("[data-friday-context-kind]")
      if (!contextElement) return
      const resolved = readContextTarget(contextElement)
      if (!resolved) return
      event.preventDefault()
      event.stopPropagation()
      openAt(contextElement, event.clientX, event.clientY)
    }

    const preserveNativeEditingMenu = (event: MouseEvent) => {
      if (isEditingSurface(event.target)) event.stopPropagation()
    }

    const handleContextKey = (event: KeyboardEvent) => {
      const opensContextMenu = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")
      if (!opensContextMenu || isEditingSurface(event.target)) return
      const contextElement = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-friday-context-kind]")
        : null
      if (!contextElement) return
      const bounds = contextElement.getBoundingClientRect()
      event.preventDefault()
      event.stopPropagation()
      openAt(contextElement, bounds.left + Math.min(bounds.width / 2, 24), bounds.top + Math.min(bounds.height / 2, 16))
    }

    document.addEventListener("contextmenu", handleContextMenu, true)
    document.addEventListener("contextmenu", preserveNativeEditingMenu)
    document.addEventListener("keydown", handleContextKey, true)
    return () => {
      document.removeEventListener("contextmenu", handleContextMenu, true)
      document.removeEventListener("contextmenu", preserveNativeEditingMenu)
      document.removeEventListener("keydown", handleContextKey, true)
    }
  }, [enabled])

  const contextKind = contextTarget?.kind
  const contextDetails = contextKind ? kindDetails[contextKind] : null
  const groups = contextTarget ? menuGroupsFor(contextTarget) : []
  const selectAction = (action: WorkbenchContextActionId) => {
    if (!contextTarget) return
    onAction({ action, target: contextTarget })
  }

  return (
    <ContextMenuPrimitive.Root open={enabled && open} onOpenChange={setOpen}>
      <ContextMenuPrimitive.Trigger asChild>
        <span ref={trigger} aria-hidden="true" tabIndex={-1} className="wb-context-menu-trigger" />
      </ContextMenuPrimitive.Trigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content
          className="wb-context-menu"
          aria-label="Workspace context menu"
          collisionPadding={10}
          onCloseAutoFocus={event => {
            event.preventDefault()
            if (focusReturn.current?.isConnected) focusReturn.current.focus({ preventScroll: true })
          }}
        >
          {contextTarget && contextDetails && (
            <>
              <ContextMenuPrimitive.Label className="wb-context-menu-heading">
                <span className="wb-context-menu-heading-icon"><contextDetails.icon aria-hidden="true" /></span>
                <span className="wb-context-menu-heading-copy">
                  <span className="wb-context-menu-kind">{contextDetails.label}</span>
                  <span className="wb-context-menu-name" title={contextTarget.path || displayName(contextTarget)}>{displayName(contextTarget)}</span>
                </span>
              </ContextMenuPrimitive.Label>
              {groups.map((group, index) => (
                <Fragment key={`${contextTarget.kind}-${index}`}>
                  {index > 0 && <ContextMenuPrimitive.Separator className="wb-context-menu-separator" />}
                  <ContextMenuPrimitive.Group className="wb-context-menu-group">
                    {group.map(item => {
                      const Icon = item.icon
                      return (
                        <ContextMenuPrimitive.Item
                          key={item.action}
                          className="wb-context-menu-item"
                          data-destructive={item.destructive || undefined}
                          disabled={item.disabled}
                          onSelect={() => selectAction(item.action)}
                        >
                          <Icon aria-hidden="true" className="wb-context-menu-item-icon" />
                          <span className="wb-context-menu-item-label">{item.label}</span>
                          {item.shortcut && <span className="wb-context-menu-shortcut">{item.shortcut}</span>}
                        </ContextMenuPrimitive.Item>
                      )
                    })}
                    {contextTarget.kind === "document" && group.some(item => item.action === "pin-tab" || item.action === "unpin-tab") && (
                      <ContextMenuPrimitive.Sub>
                        <ContextMenuPrimitive.SubTrigger className="wb-context-menu-item wb-context-menu-sub-trigger">
                          <ArrowLeft aria-hidden="true" className="wb-context-menu-item-icon" />
                          <span className="wb-context-menu-item-label">Move to pane</span>
                          <ChevronRight aria-hidden="true" className="wb-context-menu-sub-chevron" />
                        </ContextMenuPrimitive.SubTrigger>
                        <ContextMenuPrimitive.Portal>
                          <ContextMenuPrimitive.SubContent className="wb-context-menu wb-context-menu-subcontent" collisionPadding={10}>
                            <ContextMenuPrimitive.Item className="wb-context-menu-item" disabled={!contextTarget.documentId} onSelect={() => selectAction("move-main")}>
                              <ArrowLeft aria-hidden="true" className="wb-context-menu-item-icon" />
                              <span className="wb-context-menu-item-label">Main pane</span>
                            </ContextMenuPrimitive.Item>
                            <ContextMenuPrimitive.Item className="wb-context-menu-item" disabled={!contextTarget.documentId} onSelect={() => selectAction("move-side")}>
                              <ArrowRight aria-hidden="true" className="wb-context-menu-item-icon" />
                              <span className="wb-context-menu-item-label">Side pane</span>
                            </ContextMenuPrimitive.Item>
                          </ContextMenuPrimitive.SubContent>
                        </ContextMenuPrimitive.Portal>
                      </ContextMenuPrimitive.Sub>
                    )}
                  </ContextMenuPrimitive.Group>
                </Fragment>
              ))}
            </>
          )}
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  )
}
