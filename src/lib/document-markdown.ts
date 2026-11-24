import { decodeHtmlEntities, getSchema, type JSONContent } from "@tiptap/core"
import { Markdown, MarkdownManager } from "@tiptap/markdown"
import StarterKit from "@tiptap/starter-kit"
import Placeholder from "@tiptap/extension-placeholder"
import TaskList from "@tiptap/extension-task-list"
import TaskItem from "@tiptap/extension-task-item"
import { TableKit } from "@tiptap/extension-table"

export const DOCUMENT_BYTE_LIMIT = 200_000
const DOCUMENT_LINE_LIMIT = 8_000
export const DOCUMENT_SOURCE_NOTICE = "This document uses formatting that cannot safely round-trip through Document mode. Edit the exact Markdown in Source."

function withinDocumentLimits(source: string) {
  return new TextEncoder().encode(source).length <= DOCUMENT_BYTE_LIMIT && source.split("\n").length <= DOCUMENT_LINE_LIMIT
}

// Upstream renderers omit an empty heading and add an HTML sentinel for repeated
// blank paragraphs. Keep these ordinary intermediate editing states as Markdown.
const DocumentStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map(extension => {
      if (extension.name === "heading") return extension.extend({
        renderMarkdown(node, helpers) {
          const marker = "#".repeat(Number(node.attrs?.level) || 1)
          return node.content?.length ? `${marker} ${helpers.renderChildren(node.content)}` : marker
        },
      })
      if (extension.name === "paragraph") return extension.extend({
        renderMarkdown(node, helpers) { return helpers.renderChildren(node.content ?? []) },
      })
      if (extension.name === "listItem") return extension.extend({
        renderMarkdown(node, helpers, context) {
          const rendered = this.parent?.(node, helpers, context) ?? ""
          if (node.content?.length !== 1 || node.content[0].type !== "paragraph" || node.content[0].content?.length) return rendered
          // A nested '-' can become a setext underline. '*' preserves the
          // empty bullet; ordered markers need their final separator space.
          if (context.parentType === "bulletList") return context.level > 1 ? "*" : "-"
          return rendered.replace(/&nbsp;$/, "")
        },
      })
      return extension
    })
  },
})

export function documentExtensions() {
  return [
    DocumentStarterKit.configure({ underline: false, heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
    Markdown, Placeholder.configure({ placeholder: "Start writing…" }),
    TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: false } }),
  ]
}

const extensions = documentExtensions()
const schema = getSchema(extensions)
const manager = new MarkdownManager({ extensions })
const supportedTokens = new Set(["space", "paragraph", "heading", "blockquote", "list", "list_item", "taskList", "taskItem", "table", "text", "strong", "em", "codespan", "code", "del", "link", "hr", "br", "escape"])

// Compare parsed Markdown meaning, allowing syntax choices such as * vs - and
// escaped punctuation. Raw HTML/images/unknown tokens never enter the editor.
function meaning(value: unknown, depth = 0): unknown {
  if (depth > 48) throw new Error(DOCUMENT_SOURCE_NOTICE)
  if (Array.isArray(value)) {
    const normalized: unknown[] = []
    for (const item of value) {
      const next = meaning(item, depth + 1)
      if (next === null) continue
      const last = normalized.at(-1)
      if (typeof next === "string" && typeof last === "string") normalized[normalized.length - 1] = last + next
      else normalized.push(next)
    }
    return normalized
  }
  if (!value || typeof value !== "object") return value
  const record = value as Record<string, unknown>
  if (typeof record.type === "string") {
    if (!supportedTokens.has(record.type)) throw new Error(DOCUMENT_SOURCE_NOTICE)
    if (record.type === "space") return null
    if (record.type === "heading" && typeof record.depth === "number" && record.depth > 3) throw new Error(DOCUMENT_SOURCE_NOTICE)
    if ((record.type === "text" || record.type === "escape") && !record.tokens) return decodeHtmlEntities(String(record.text ?? ""))
  }
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    if (["raw", "codeBlockStyle", "escaped", "loose"].includes(key) || (key === "text" && record.tokens) || (key === "start" && record.ordered === false)) continue
    result[key] = meaning(record[key], depth + 1)
  }
  return result
}

function checkedJSON(content: JSONContent): JSONContent {
  const normalize = (node: JSONContent): JSONContent => {
    const children = node.content?.map(normalize)
    // CommonMark's empty quote has no children, while ProseMirror requires one
    // block. The empty paragraph adds no text and survives later typing.
    if (["doc", "blockquote", "listItem", "taskItem"].includes(node.type ?? "") && !children?.length) return { ...node, content: [{ type: "paragraph" }] }
    return { ...node, ...(children ? { content: children } : {}) }
  }
  const nonempty = normalize(content)
  const node = schema.nodeFromJSON(nonempty)
  node.check()
  return node.toJSON() as JSONContent
}

/** Entity-encode edge spaces so Markdown parsing retains actual typed whitespace. */
function renderDocumentMarkdown(content: JSONContent): string {
  const paragraphs = content.content ?? []
  if (content.type === "doc" && paragraphs.every(node => node.type === "paragraph" && !node.content?.length)) {
    // A whitespace-only document is boundary space: the parser creates one
    // paragraph per two line breaks, with one empty paragraph as its fallback.
    return paragraphs.length > 1 ? "\n".repeat(paragraphs.length * 2) : ""
  }
  const identity = JSON.stringify(content)
  let prefix = "FRIDAYMDWHITESPACETOKEN"
  while (identity.includes(prefix)) prefix += "X"
  const replacements: [string, string][] = []
  const protect = (text: string) => {
    const token = `${prefix}${replacements.length}END`
    replacements.push([token, Array.from(text, char => `&#${char.charCodeAt(0)};`).join("")])
    return token
  }
  const prepare = (node: JSONContent): JSONContent => {
    if (node.type === "codeBlock") return node
    const children = node.content?.map((child, index, siblings) => {
      if (child.type !== "text" || !child.text || child.marks?.some(mark => mark.type === "code")) return prepare(child)
      let text = child.text
      if (/^[ \t]+$/.test(text)) text = protect(text)
      else {
        if (index === 0) text = text.replace(/^[ \t]+/, protect)
        if (index === siblings.length - 1) text = text.replace(/[ \t]+$/, protect)
      }
      return { ...child, text }
    })
    return { ...node, ...(children ? { content: children } : {}) }
  }
  let serialized = manager.serialize(prepare(content))
  for (const [token, whitespace] of replacements) serialized = serialized.replaceAll(token, whitespace)
  return serialized
}

export type DocumentImport = { supported: true; content: JSONContent } | { supported: false; reason: string }
export function importDocumentMarkdown(source: string): DocumentImport {
  if (!withinDocumentLimits(source)) return { supported: false, reason: "Large documents use Source mode to keep editing responsive. Your exact text is retained." }
  if (/^(?:---|\+\+\+)\r?\n/.test(source) || /^\s*\[\^[^\]]+\]:/m.test(source) || /^\s*\$\$/m.test(source) || /\u0000/.test(source)) return { supported: false, reason: DOCUMENT_SOURCE_NOTICE }
  try {
    const originalMeaning = JSON.stringify(meaning(manager.instance.lexer(source)))
    const content = checkedJSON(manager.parse(source))
    const serialized = renderDocumentMarkdown(content)
    if (JSON.stringify(meaning(manager.instance.lexer(serialized))) !== originalMeaning || JSON.stringify(checkedJSON(manager.parse(serialized))) !== JSON.stringify(content)) return { supported: false, reason: DOCUMENT_SOURCE_NOTICE }
    return { supported: true, content }
  } catch { return { supported: false, reason: DOCUMENT_SOURCE_NOTICE } }
}

/** Match the original file's line endings and final newline convention. */
export function documentLineEndings(markdown: string, original: string): string {
  const normalized = markdown.replace(/\r\n|\r/g, "\n").replace(/\n+$/, "")
  const ending = original.match(/(?:\r\n|\n|\r)+$/)?.[0] ?? ""
  const separator = original.includes("\r\n") ? "\r\n" : "\n"
  return normalized.replaceAll("\n", separator) + ending
}

/** Refuse a rich edit that Markdown cannot represent without losing content. */
export function serializeDocumentMarkdown(content: JSONContent, original: string): string | null {
  try {
    const checked = checkedJSON(content)
    const identity = JSON.stringify(checked)
    const equivalent = (source: string) => JSON.stringify(checkedJSON(manager.parse(source))) === identity
    const serialized = renderDocumentMarkdown(checked)
    if (!withinDocumentLimits(serialized) || !equivalent(serialized)) return null
    let draft = documentLineEndings(serialized, original)
    if (!equivalent(draft)) {
      const ending = original.match(/(?:\r\n|\n|\r)+$/)?.[0] ?? ""
      const separator = original.includes("\r\n") ? "\r\n" : "\n"
      // Keep the original final-newline convention only while it represents
      // the edited structure; old blank lines must not restore deleted blocks.
      draft = serialized.replace(/\r\n|\r/g, "\n").replaceAll("\n", separator)
      if (ending && !draft.endsWith("\n")) draft += separator
      if (!equivalent(draft)) return null
    }
    return withinDocumentLimits(draft) ? draft : null
  } catch { return null }
}
