export function parseDelimited(text: string, delimiter = ","): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = "", quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++ }
      else if (quoted || !cell.length) quoted = !quoted
      else cell += char
    } else if (char === delimiter && !quoted) { row.push(cell); cell = "" }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index++
      row.push(cell); rows.push(row); row = []; cell = ""
      if (rows.length >= 201) return rows
    } else cell += char
  }
  if (quoted) throw new Error("The data has an unclosed quoted cell. Open Source to repair it.")
  if (row.length || cell.length) { row.push(cell); rows.push(row) }
  return rows
}
