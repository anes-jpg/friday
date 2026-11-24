import { describe, expect, it } from "vitest"
import { decodeJwt } from "../src/lib/jwt-decode"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url")
const header = encode({ alg: "HS256", typ: "JWT" })

describe("JWT inspection", () => {
  it("decodes UTF-8 claims and base64url characters without changing text", () => {
    const payload = { name: "José 東京 😀 \u{10ffff}" }
    const encoded = encode(payload)
    expect(encoded).toMatch(/[_-]/)
    expect(decodeJwt(`${header}.${encoded}.unchecked`)?.payload).toEqual(payload)
  })
  it("accepts unpadded or padded segments and an optional Bearer prefix", () => {
    const payload = encode({ sub: "a" })
    const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")
    expect(decodeJwt(`  Bearer ${header}.${padded}.unchecked  `)?.payload).toEqual({ sub: "a" })
    expect(decodeJwt(`${header}.${payload}.unchecked`)?.payload).toEqual({ sub: "a" })
  })
  it("rejects invalid bytes, JSON and malformed compact tokens", () => {
    for (const token of [`${header}.a.sig`, `${header}._w.sig`, `${header}.eA.sig`, `${header}.!.sig`, `${header}.${header}`, `${header}.${header}.a.b.c`]) {
      expect(decodeJwt(token)).toBeNull()
    }
  })
  it("returns decoded data without a misleading verification flag", () => {
    const decoded = decodeJwt(`${header}.${encode({ exp: 0 })}.forged`)
    expect(decoded).toEqual({ header: { alg: "HS256", typ: "JWT" }, payload: { exp: 0 } })
    expect(decoded).not.toHaveProperty("valid")
  })
})
