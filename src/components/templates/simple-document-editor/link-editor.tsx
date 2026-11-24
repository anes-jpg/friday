import type { Editor } from "@tiptap/core"
import { Link2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/** EditorCN link control adapted to FRIDAY's existing local controls. */
export function DocumentLinkEditor({ editor, active }: { editor: Editor | null; active: boolean }) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")
  const [error, setError] = useState("")
  const returnToDocument = useRef(false)
  const editable = Boolean(editor && !editor.isDestroyed && editor.isEditable)

  useEffect(() => { setOpen(false); setError("") }, [editor])

  const apply = () => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return
    try {
      const parsed = new URL(url.trim())
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("invalid link")
      editor.chain().focus().extendMarkRange("link").setLink({ href: parsed.href }).run()
      returnToDocument.current = true
      setOpen(false)
    } catch { setError("Enter a complete http or https web address.") }
  }

  return <Popover open={open} onOpenChange={next => {
    setOpen(next)
    setError("")
    if (next && editor && !editor.isDestroyed) {
      returnToDocument.current = false
      const href: unknown = editor.getAttributes("link").href
      setUrl(typeof href === "string" ? href : "")
    }
  }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="icon" aria-label="Edit link" title="Edit link" aria-pressed={active} disabled={!editable} className="friday-document-control" onMouseDown={event => event.preventDefault()}><Link2 aria-hidden /></Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="friday-document-popover" onCloseAutoFocus={event => {
      if (returnToDocument.current && editor && !editor.isDestroyed && editor.isEditable) { event.preventDefault(); editor.commands.focus() }
      returnToDocument.current = false
    }}>
      <form className="friday-document-link-form" onSubmit={event => { event.preventDefault(); apply() }}>
        <label>Web address<Input type="url" value={url} placeholder="https://example.com" onChange={event => { setUrl(event.target.value); setError("") }} aria-invalid={Boolean(error)} autoComplete="off" /></label>
        {error && <p role="alert" className="friday-document-error">{error}</p>}
        <div className="friday-document-popover-actions">
          <Button type="button" variant="ghost" size="sm" disabled={!active} onClick={() => { if (editor && !editor.isDestroyed && editor.isEditable) { editor.chain().focus().extendMarkRange("link").unsetLink().run(); returnToDocument.current = true; setOpen(false) } }}>Remove link</Button>
          <Button type="submit" variant="outline" size="sm" disabled={!url.trim()}>Apply link</Button>
        </div>
      </form>
    </PopoverContent>
  </Popover>
}
