export type MockupPoint = readonly [number, number]
/** Clockwise: upper left, upper right, lower right, lower left. */
export type MockupQuad = readonly [MockupPoint, MockupPoint, MockupPoint, MockupPoint]
export type MockupHomography = readonly [number, number, number, number, number, number, number, number]

export function mockupHomography(quad: MockupQuad): MockupHomography {
  if (quad.some(point => point.some(value => !Number.isFinite(value)))) throw new Error("The mockup perspective must contain finite coordinates.")
  const source: MockupQuad = [[0, 0], [1, 0], [1, 1], [0, 1]], rows: number[][] = []
  source.forEach(([u, v], index) => {
    const [x, y] = quad[index]
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x], [0, 0, 0, u, v, 1, -u * y, -v * y, y])
  })
  for (let column = 0; column < 8; column++) {
    let pivot = column
    for (let row = column + 1; row < 8; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row
    if (Math.abs(rows[pivot][column]) < 1e-9) throw new Error("The mockup perspective has collapsed corners.")
    ;[rows[column], rows[pivot]] = [rows[pivot], rows[column]]
    const divisor = rows[column][column]
    for (let field = column; field <= 8; field++) rows[column][field] /= divisor
    for (let row = 0; row < 8; row++) if (row !== column) {
      const factor = rows[row][column]
      for (let field = column; field <= 8; field++) rows[row][field] -= factor * rows[column][field]
    }
  }
  return rows.map(row => row[8]) as unknown as MockupHomography
}

export function projectMockupPoint(matrix: MockupHomography, u: number, v: number): MockupPoint {
  const divisor = matrix[6] * u + matrix[7] * v + 1
  if (!Number.isFinite(divisor) || Math.abs(divisor) < 1e-9) throw new Error("The mockup perspective cannot be projected.")
  return [(matrix[0] * u + matrix[1] * v + matrix[2]) / divisor, (matrix[3] * u + matrix[4] * v + matrix[5]) / divisor]
}

function triangle(context: CanvasRenderingContext2D, artwork: HTMLCanvasElement, source: readonly [MockupPoint, MockupPoint, MockupPoint], destination: readonly [MockupPoint, MockupPoint, MockupPoint]): void {
  const [[x0, y0], [x1, y1], [x2, y2]] = source, [[u0, v0], [u1, v1], [u2, v2]] = destination
  const divisor = x0 * (y1 - y2) + x1 * (y2 - y0) + x2 * (y0 - y1)
  if (Math.abs(divisor) < 1e-9) return
  const a = (u0 * (y1 - y2) + u1 * (y2 - y0) + u2 * (y0 - y1)) / divisor
  const b = (v0 * (y1 - y2) + v1 * (y2 - y0) + v2 * (y0 - y1)) / divisor
  const c = (u0 * (x2 - x1) + u1 * (x0 - x2) + u2 * (x1 - x0)) / divisor
  const d = (v0 * (x2 - x1) + v1 * (x0 - x2) + v2 * (x1 - x0)) / divisor
  const e = (u0 * (x1 * y2 - x2 * y1) + u1 * (x2 * y0 - x0 * y2) + u2 * (x0 * y1 - x1 * y0)) / divisor
  const f = (v0 * (x1 * y2 - x2 * y1) + v1 * (x2 * y0 - x0 * y2) + v2 * (x0 * y1 - x1 * y0)) / divisor
  context.save(); context.beginPath()
  const centerX = (u0 + u1 + u2) / 3, centerY = (v0 + v1 + v2) / 3
  destination.forEach(([x, y], index) => {
    const length = Math.hypot(x - centerX, y - centerY), amount = length ? 0.55 / length : 0
    const px = x + (x - centerX) * amount, py = y + (y - centerY) * amount
    if (index) context.lineTo(px, py); else context.moveTo(px, py)
  })
  context.closePath(); context.clip(); context.transform(a, b, c, d, e, f)
  context.drawImage(artwork, 0, 0); context.restore()
}

export function warpMockupArtwork(context: CanvasRenderingContext2D, artwork: HTMLCanvasElement, quad: MockupQuad, signal: AbortSignal): void {
  const matrix = mockupHomography(quad), divisions = 32
  context.save(); context.beginPath(); quad.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y)); context.closePath(); context.clip()
  try {
    for (let row = 0; row < divisions; row++) {
      if (signal.aborted) throw new DOMException("Mockup cancelled", "AbortError")
      for (let column = 0; column < divisions; column++) {
        const u = column / divisions, v = row / divisions, right = (column + 1) / divisions, bottom = (row + 1) / divisions
        const source: MockupQuad = [[u * artwork.width, v * artwork.height], [right * artwork.width, v * artwork.height], [right * artwork.width, bottom * artwork.height], [u * artwork.width, bottom * artwork.height]]
        const destination: MockupQuad = [[u, v], [right, v], [right, bottom], [u, bottom]].map(([x, y]) => projectMockupPoint(matrix, x, y)) as unknown as MockupQuad
        triangle(context, artwork, [source[0], source[1], source[2]], [destination[0], destination[1], destination[2]])
        triangle(context, artwork, [source[0], source[2], source[3]], [destination[0], destination[2], destination[3]])
      }
    }
  } finally { context.restore() }
}
