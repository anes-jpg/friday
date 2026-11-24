import { useEffect, useMemo, useRef } from "react"
import { useEditor } from "@tiptap/react"
import { SimpleDocumentEditor } from "@/components/templates/simple-document-editor"
import { documentExtensions, importDocumentMarkdown, serializeDocumentMarkdown } from "@/lib/document-markdown"
import { useWorkbench, type WorkbenchDocument } from "@/lib/workbench"

interface Props {
  document: WorkbenchDocument
  onSelection: (text: string) => void
  onUnsupported: (reason: string) => void
}

export default function MarkdownDocumentEditor({ document, onSelection, onUnsupported }: Props) {
  const initial = useMemo(() => importDocumentMarkdown(document.content), [document.id, document.path, document.projectId])
  const applied = useRef(document.content)
  const imported = useRef(initial)
  // Own keystrokes already passed serialization checks; only reparse external edits.
  const loaded = useMemo(() => document.content === applied.current ? imported.current : importDocumentMarkdown(document.content), [document.content])
  const current = useRef({ document, onSelection, onUnsupported })
  current.current = { document, onSelection, onUnsupported }
  const baseline = useRef(document.content)
  const live = useRef(true)
  const syncing = useRef(false)
  const extensions = useMemo(documentExtensions, [])
  const editor = useEditor({
    extensions, content: loaded.supported ? loaded.content : "", immediatelyRender: false,
    shouldRerenderOnTransaction: false, editable: loaded.supported && !document.readOnly,
    editorProps: { attributes: { role: "textbox", "aria-multiline": "true", "aria-label": `Edit ${document.title}` } },
    onSelectionUpdate: ({ editor: selected }) => {
      if (!live.current || syncing.current) return
      const { from, to } = selected.state.selection
      current.current.onSelection(selected.state.doc.textBetween(from, to, "\n"))
    },
    onUpdate: ({ editor: changed, transaction }) => {
      if (!live.current || syncing.current || !transaction.docChanged) return
      const owner = current.current.document
      const stored = useWorkbench.getState().documents.find(candidate => candidate.id === owner.id)
      if (!stored || stored.path !== owner.path || stored.projectId !== owner.projectId || stored.readOnly || stored.content !== applied.current) return
      const draft = serializeDocumentMarkdown(changed.getJSON(), baseline.current)
      if (draft === null) {
        // Unsupported pasted/formatted content cannot silently destroy source.
        syncing.current = true
        const previous = importDocumentMarkdown(applied.current)
        if (previous.supported) changed.commands.setContent(previous.content, { emitUpdate: false })
        syncing.current = false
        current.current.onSelection("")
        current.current.onUnsupported("That edit cannot be represented safely in Markdown. The last draft is retained in Source.")
        return
      }
      applied.current = draft
      useWorkbench.getState().update(owner.id, { content: draft })
      const { from, to } = changed.state.selection
      current.current.onSelection(changed.state.doc.textBetween(from, to, "\n"))
    },
  }, [document.id, document.path, document.projectId])

  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (!loaded.supported) { editor.setEditable(false); current.current.onSelection(""); current.current.onUnsupported(loaded.reason); return }
    if (document.content !== applied.current) {
      syncing.current = true
      editor.commands.setContent(loaded.content, { emitUpdate: false })
      applied.current = document.content
      imported.current = loaded
      baseline.current = document.content
      syncing.current = false
      current.current.onSelection("")
    }
    editor.setEditable(!document.readOnly)
  }, [editor, loaded, document.content, document.readOnly])

  if (!loaded.supported) return null
  if (!editor) return <p role="status">Opening document editor…</p>
  return <SimpleDocumentEditor editor={editor} title={document.title.replace(/\.(md|markdown)$/i, "")} path={document.path?.split(/[\\/]/).slice(-3, -1)} />
}
