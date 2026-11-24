import type { Editor } from "@tiptap/core"
import { Bold, Italic, Strikethrough, Code2, Quote, List, ListOrdered, ListTodo, Undo2, Redo2, IndentDecrease, IndentIncrease, Plus, Minus, Table2, type LucideIcon } from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { DocumentLinkEditor } from "./link-editor"

export interface DocumentEditorState {
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
  heading: string
  bulletList: boolean
  orderedList: boolean
  taskList: boolean
  blockquote: boolean
  link: boolean
  canUndo: boolean
  canRedo: boolean
  canIndent: boolean
  canOutdent: boolean
  table: boolean
  words: number
  characters: number
}

function Control({ editor, label, icon: Icon, active, disabled, action }: { editor: Editor | null; label: string; icon: LucideIcon; active?: boolean; disabled?: boolean; action: (current: Editor) => void }) {
  return <Button type="button" variant="ghost" size="icon" className="friday-document-control" aria-label={label} title={label} aria-pressed={active} disabled={disabled || !editor || editor.isDestroyed || !editor.isEditable} onMouseDown={event => event.preventDefault()} onClick={() => { if (editor && !editor.isDestroyed && editor.isEditable) action(editor) }}><Icon aria-hidden /></Button>
}

export function InlineDocumentControls({ editor, state }: { editor: Editor | null; state: DocumentEditorState }) {
  return <>
    <Control editor={editor} label="Bold" icon={Bold} active={state.bold} action={current => { current.chain().focus().toggleBold().run() }} />
    <Control editor={editor} label="Italic" icon={Italic} active={state.italic} action={current => { current.chain().focus().toggleItalic().run() }} />
    <Control editor={editor} label="Strikethrough" icon={Strikethrough} active={state.strike} action={current => { current.chain().focus().toggleStrike().run() }} />
    <Control editor={editor} label="Inline code" icon={Code2} active={state.code} action={current => { current.chain().focus().toggleCode().run() }} />
    <DocumentLinkEditor editor={editor} active={state.link} />
  </>
}

function InsertMenu({ editor, table }: { editor: Editor | null; table: boolean }) {
  const [open, setOpen] = useState(false)
  const returnToDocument = useRef(false)
  const insert = (action: (current: Editor) => void) => { if (editor && !editor.isDestroyed && editor.isEditable) { action(editor); returnToDocument.current = true; setOpen(false) } }
  return <Popover open={open} onOpenChange={next => { if (next) returnToDocument.current = false; setOpen(next) }}>
    <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="friday-document-insert" disabled={!editor || editor.isDestroyed || !editor.isEditable} onMouseDown={event => event.preventDefault()}><Plus aria-hidden />Insert</Button></PopoverTrigger>
    <PopoverContent align="end" className="friday-document-popover friday-document-insert-menu" onCloseAutoFocus={event => {
      if (returnToDocument.current && editor && !editor.isDestroyed && editor.isEditable) { event.preventDefault(); editor.commands.focus() }
      returnToDocument.current = false
    }}>
      <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() })}><Table2 aria-hidden />Table</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().toggleCodeBlock().run() })}><Code2 aria-hidden />Code block</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().setHorizontalRule().run() })}><Minus aria-hidden />Divider</Button>
      {table && <>
        <Separator />
        <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().addRowAfter().run() })}>Add row below</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().addColumnAfter().run() })}>Add column after</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => insert(current => { current.chain().focus().deleteTable().run() })}>Remove table</Button>
      </>}
    </PopoverContent>
  </Popover>
}

/** Markdown-safe subset of EditorCN's document toolbar. */
export function DocumentToolbar({ editor, state }: { editor: Editor | null; state: DocumentEditorState }) {
  const editable = Boolean(editor && !editor.isDestroyed && editor.isEditable)
  const returnToDocument = useRef(false)
  return <div className="friday-document-toolbar" role="toolbar" aria-label="Document formatting">
    <div className="friday-document-toolbar-group">
      <Control editor={editor} label="Undo" icon={Undo2} disabled={!state.canUndo} action={current => { current.chain().focus().undo().run() }} />
      <Control editor={editor} label="Redo" icon={Redo2} disabled={!state.canRedo} action={current => { current.chain().focus().redo().run() }} />
    </div>
    <Separator orientation="vertical" className="friday-document-toolbar-separator" />
    <Select value={state.heading} disabled={!editable} onOpenChange={open => { if (open) returnToDocument.current = false }} onValueChange={value => {
      if (!editor || editor.isDestroyed) return
      returnToDocument.current = true
      const chain = editor.chain().focus()
      if (value === "h1") chain.setHeading({ level: 1 }).run()
      else if (value === "h2") chain.setHeading({ level: 2 }).run()
      else if (value === "h3") chain.setHeading({ level: 3 }).run()
      else chain.setParagraph().run()
    }}>
      <SelectTrigger size="sm" aria-label="Text style" className="friday-document-style-trigger"><SelectValue /></SelectTrigger>
      <SelectContent className="friday-document-select" onCloseAutoFocus={event => {
        if (returnToDocument.current && editor && !editor.isDestroyed && editor.isEditable) { event.preventDefault(); editor.commands.focus() }
        returnToDocument.current = false
      }}><SelectGroup><SelectItem value="paragraph">Paragraph</SelectItem><SelectItem value="h1">Heading 1</SelectItem><SelectItem value="h2">Heading 2</SelectItem><SelectItem value="h3">Heading 3</SelectItem></SelectGroup></SelectContent>
    </Select>
    <div className="friday-document-toolbar-group"><InlineDocumentControls editor={editor} state={state} /></div>
    <Separator orientation="vertical" className="friday-document-toolbar-separator" />
    <div className="friday-document-toolbar-group">
      <Control editor={editor} label="Bullet list" icon={List} active={state.bulletList} action={current => { current.chain().focus().toggleBulletList().run() }} />
      <Control editor={editor} label="Numbered list" icon={ListOrdered} active={state.orderedList} action={current => { current.chain().focus().toggleOrderedList().run() }} />
      <Control editor={editor} label="Task list" icon={ListTodo} active={state.taskList} action={current => { current.chain().focus().toggleTaskList().run() }} />
      <Control editor={editor} label="Indent list" icon={IndentIncrease} disabled={!state.canIndent} action={current => { current.chain().focus().sinkListItem(state.taskList ? "taskItem" : "listItem").run() }} />
      <Control editor={editor} label="Outdent list" icon={IndentDecrease} disabled={!state.canOutdent} action={current => { current.chain().focus().liftListItem(state.taskList ? "taskItem" : "listItem").run() }} />
      <Control editor={editor} label="Block quote" icon={Quote} active={state.blockquote} action={current => { current.chain().focus().toggleBlockquote().run() }} />
    </div>
    <InsertMenu editor={editor} table={state.table} />
  </div>
}
