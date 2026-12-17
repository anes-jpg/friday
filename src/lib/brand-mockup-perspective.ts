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
  const lengths = [Math.hypot(u1 - u2, v1 - v2), Math.hypot(u2 - u0, v2 - v0), Math.hypot(u0 - u1, v0 - v1)]
  const perimeter = lengths[0] + lengths[1] + lengths[2]
  const radius = Math.abs((u1 - u0) * (v2 - v0) - (v1 - v0) * (u2 - u0)) / perimeter
  if (!Number.isFinite(radius) || radius < 1e-9) return
  const centerX = (u0 * lengths[0] + u1 * lengths[1] + u2 * lengths[2]) / perimeter
  const centerY = (v0 * lengths[0] + v1 * lengths[1] + v2 * lengths[2]) / perimeter
  context.save(); context.beginPath()
  // Offset every edge by one output pixel. A radial vertex offset undercovers
  // acute triangles, exposing partially covered pixels along the mesh.
  destination.forEach(([x, y], index) => {
    const px = x + (x - centerX) / radius, py = y + (y - centerY) / radius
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

/** Cubic PSD envelope controls are control points, rather than sampled mesh vertices. */
export function projectMockupMeshPoint(mesh: { points: readonly MockupPoint[]; interpolation: "bezier" | "bilinear" }, u: number, v: number): MockupPoint {
  if (mesh.points.length !== 16) throw new Error("A mockup envelope needs sixteen control points.")
  if (mesh.interpolation === "bilinear") {
    const column = Math.min(2, Math.floor(u * 3)), row = Math.min(2, Math.floor(v * 3))
    const x = u * 3 - column, y = v * 3 - row
    const weights = [(1 - x) * (1 - y), x * (1 - y), x * y, (1 - x) * y]
    const points = [mesh.points[row * 4 + column], mesh.points[row * 4 + column + 1], mesh.points[(row + 1) * 4 + column + 1], mesh.points[(row + 1) * 4 + column]]
    return [points.reduce((sum, point, index) => sum + point[0] * weights[index], 0), points.reduce((sum, point, index) => sum + point[1] * weights[index], 0)]
  }
  const basis = (t: number) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
  const horizontal = basis(u), vertical = basis(v)
  let x = 0, y = 0
  mesh.points.forEach((point, index) => { const weight = horizontal[index % 4] * vertical[Math.floor(index / 4)]; x += point[0] * weight; y += point[1] * weight })
  return [x, y]
}

export function warpMockupMeshArtwork(context: CanvasRenderingContext2D, artwork: HTMLCanvasElement, mesh: { points: readonly MockupPoint[]; interpolation: "bezier" | "bilinear" }, signal: AbortSignal): void {
  const divisions = 48
  for (let row = 0; row < divisions; row++) {
    if (signal.aborted) throw new DOMException("Mockup cancelled", "AbortError")
    for (let column = 0; column < divisions; column++) {
      const u = column / divisions, v = row / divisions, right = (column + 1) / divisions, bottom = (row + 1) / divisions
      const source: MockupQuad = [[u * artwork.width, v * artwork.height], [right * artwork.width, v * artwork.height], [right * artwork.width, bottom * artwork.height], [u * artwork.width, bottom * artwork.height]]
      const destination = [[u, v], [right, v], [right, bottom], [u, bottom]].map(([x, y]) => projectMockupMeshPoint(mesh, x, y))
      triangle(context, artwork, [source[0], source[1], source[2]], [destination[0], destination[1], destination[2]])
      triangle(context, artwork, [source[0], source[2], source[3]], [destination[0], destination[2], destination[3]])
    }
  }
}
