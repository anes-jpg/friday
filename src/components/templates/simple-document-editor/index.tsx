/**
 * Adapted from EditorCN Simple Document Editor by Abdullah Mukadam (MIT).
 * Source: https://editorcn.vercel.app/r/simple-document-editor.json
 * FRIDAY owns the editor instance, exact draft text, persistence and approvals.
 */
import type { Editor } from "@tiptap/core"
import { EditorContent, useEditorState } from "@tiptap/react"
import { BubbleMenu } from "@tiptap/react/menus"
import { ChevronRight, FileText } from "lucide-react"
import { cn } from "@/lib/utils"
import { DocumentToolbar, InlineDocumentControls, type DocumentEditorState } from "./toolbar"
import "./style.css"

export interface SimpleDocumentEditorProps {
  editor: Editor | null
  title: string
  path?: string[]
  className?: string
}

const EMPTY_STATE: DocumentEditorState = { bold: false, italic: false, strike: false, code: false, heading: "paragraph", bulletList: false, orderedList: false, taskList: false, blockquote: false, link: false, canUndo: false, canRedo: false, canIndent: false, canOutdent: false, table: false, words: 0, characters: 0 }
const BUBBLE_OPTIONS = { placement: "top" as const, offset: 8 }

export function SimpleDocumentEditor({ editor, title, path, className }: SimpleDocumentEditorProps) {
  const state = useEditorState({ editor, selector: ({ editor: current }) => {
    if (!current || current.isDestroyed) return EMPTY_STATE
    const text = current.state.doc.textBetween(0, current.state.doc.content.size, " ")
    const heading = [1, 2, 3].find(level => current.isActive("heading", { level }))
    const taskList = current.isActive("taskList")
    return {
      bold: current.isActive("bold"), italic: current.isActive("italic"), strike: current.isActive("strike"), code: current.isActive("code"), heading: heading ? `h${heading}` : "paragraph", bulletList: current.isActive("bulletList"), orderedList: current.isActive("orderedList"), taskList, blockquote: current.isActive("blockquote"), link: current.isActive("link"), canUndo: current.can().undo(), canRedo: current.can().redo(), canIndent: current.can().sinkListItem(taskList ? "taskItem" : "listItem"), canOutdent: current.can().liftListItem(taskList ? "taskItem" : "listItem"), table: current.isActive("table"), words: text.trim() ? text.trim().split(/\s+/).length : 0, characters: text.length,
    }
  } }) ?? EMPTY_STATE

  return <section className={cn("friday-document-editor", className)} aria-label={`Document editor: ${title}`}>
    <header className="friday-document-header">
      <FileText aria-hidden />
      <nav aria-label="Document breadcrumb">{path?.map((segment, index) => <span className="friday-document-breadcrumb-segment" key={`${index}:${segment}`}>{segment}<ChevronRight aria-hidden /></span>)}<span className="friday-document-breadcrumb-title" title={title}>{title}</span></nav>
      <span className="friday-document-format">Markdown</span>
    </header>
    <div className="friday-document-scroll">
      <DocumentToolbar editor={editor} state={state} />
      <article className="friday-document-paper">
        <h1 className="friday-document-title">{title}</h1>
        <EditorContent editor={editor} className="friday-document-content" spellCheck />
      </article>
    </div>
    {editor && !editor.isDestroyed && <BubbleMenu editor={editor} options={BUBBLE_OPTIONS} updateDelay={100} className="friday-document-bubble" role="toolbar" aria-label="Selected text formatting" shouldShow={({ editor: current, state: currentState }) => current.isEditable && !currentState.selection.empty && !current.isActive("codeBlock")}><InlineDocumentControls editor={editor} state={state} /></BubbleMenu>}
    <footer className="friday-document-footer"><span>{state.words.toLocaleString()} words</span><span>{state.characters.toLocaleString()} characters</span><span className="friday-document-reading-time">{Math.max(1, Math.ceil(state.words / 200))} min read</span><span className="friday-document-selection-hint">Select text for quick formatting</span></footer>
  </section>
}
