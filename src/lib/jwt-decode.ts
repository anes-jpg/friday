function decodeSegment(segment: string): unknown {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(segment)) throw new Error("Invalid base64url segment")
  const unpadded = segment.replace(/=+$/, "")
  if (unpadded.length % 4 === 1) throw new Error("Invalid base64url length")
  const base64 = unpadded.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(unpadded.length / 4) * 4, "=")
  const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
}

// Inspection only. Decoding a JWT does not authenticate its signature or claims.
export function decodeJwt(token: string): { header: unknown; payload: unknown } | null {
  try {
    const parts = token.trim().replace(/^Bearer\s+/i, "").split(".")
    if (parts.length !== 3) return null
    return { header: decodeSegment(parts[0]), payload: decodeSegment(parts[1]) }
  } catch {
    return null
  }
}
