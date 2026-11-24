// The form is deliberately limited to schemas whose constraints we can represent.
// Complex or unknown JSON Schema keywords retain the original JSON editor.
export interface McpFormField {
  name: string; label: string; description: string; type: "string" | "number" | "integer" | "boolean"
  required: boolean; choices: (string | number | boolean)[] | null; minimum?: number; maximum?: number; minLength?: number; maxLength?: number
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value) }
const rootKeys = new Set(["$schema", "$id", "title", "description", "type", "properties", "required", "additionalProperties"])
const fieldKeys = new Set(["title", "description", "type", "enum", "default", "examples", "minimum", "maximum", "minLength", "maxLength"])
export function mcpFormFields(schema: Record<string, unknown>): McpFormField[] | null {
  if (schema.type !== "object" || !record(schema.properties) || Object.keys(schema).some(key => !rootKeys.has(key))) return null
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") return null
  if (schema.required !== undefined && (!Array.isArray(schema.required) || !schema.required.every(value => typeof value === "string"))) return null
  const required = new Set(Array.isArray(schema.required) ? schema.required as string[] : [])
  const entries = Object.entries(schema.properties)
  if (entries.length > 40 || [...required].some(name => !Object.hasOwn(schema.properties as Record<string, unknown>, name))) return null
  const fields: McpFormField[] = []
  for (const [name, property] of entries) {
    if (!record(property) || Object.keys(property).some(key => !fieldKeys.has(key))) return null
    const type = property.type
    if (type !== "string" && type !== "number" && type !== "integer" && type !== "boolean") return null
    const enumValues = property.enum
    if (enumValues !== undefined && (!Array.isArray(enumValues) || !enumValues.length || enumValues.length > 100 || enumValues.some(value => typeof value !== (type === "integer" ? "number" : type)))) return null
    for (const key of ["minimum", "maximum", "minLength", "maxLength"]) if (property[key] !== undefined && (typeof property[key] !== "number" || !Number.isFinite(property[key]))) return null
    fields.push({ name, label: typeof property.title === "string" ? property.title : name.replace(/[_-]/g, " "), description: typeof property.description === "string" ? property.description : "", type, required: required.has(name), choices: enumValues ? enumValues as (string | number | boolean)[] : null, minimum: property.minimum as number | undefined, maximum: property.maximum as number | undefined, minLength: property.minLength as number | undefined, maxLength: property.maxLength as number | undefined })
  }
  return fields
}
export function parseMcpArguments(text: string, schema: Record<string, unknown>): Record<string, unknown> {
  if (text.length > 250_000) throw new Error("Tool arguments exceed 250 KB")
  const value: unknown = JSON.parse(text)
  if (!record(value)) throw new Error("Tool arguments must be a JSON object")
  const fields = mcpFormFields(schema)
  if (!fields) return value // The server remains authoritative for unsupported schema constraints.
  if (schema.additionalProperties === false && Object.keys(value).some(key => !fields.some(field => field.name === key))) throw new Error("Remove fields that are not in this tool’s input schema")
  for (const field of fields) {
    if (!Object.hasOwn(value, field.name)) { if (field.required) throw new Error(`${field.label} is required`); continue }
    const input = value[field.name]
    const expected = field.type === "integer" ? "number" : field.type
    if (typeof input !== expected || (typeof input === "number" && (!Number.isFinite(input) || (field.type === "integer" && !Number.isInteger(input))))) throw new Error(`${field.label} must be a ${field.type}`)
    if (field.choices && !field.choices.includes(input as string | number | boolean)) throw new Error(`Choose an allowed value for ${field.label}`)
    if (typeof input === "string" && ((field.minLength !== undefined && [...input].length < field.minLength) || (field.maxLength !== undefined && [...input].length > field.maxLength))) throw new Error(`${field.label} does not meet its length limit`)
    if (typeof input === "number" && ((field.minimum !== undefined && input < field.minimum) || (field.maximum !== undefined && input > field.maximum))) throw new Error(`${field.label} is outside its allowed range`)
  }
  return value
}
export function updateMcpArgument(text: string, field: McpFormField, input: string): string {
  const value: unknown = JSON.parse(text)
  if (!record(value)) throw new Error("Tool arguments must be a JSON object")
  if (input === "" && (!field.required || field.type !== "string")) delete value[field.name]
  else if (field.type === "number" || field.type === "integer") {
    if (!input.trim() || !Number.isFinite(Number(input))) throw new Error(`${field.label} needs a number`)
    value[field.name] = Number(input)
  } else if (field.type === "boolean") value[field.name] = input === "true"
  else value[field.name] = input
  return JSON.stringify(value, null, 2)
}
