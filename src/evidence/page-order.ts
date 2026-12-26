/** PDF page space: origin at the bottom left, y grows upward. */
export type LineBox = { text: string; x: number; y: number; width: number; height: number }
export type PageBox = { x: number; y: number; width: number; height: number }
/** `lines` must stay in PDFKit's order: table blocks keep it. */
export type PageLines = { text: string; box: PageBox; lines: LineBox[] }

// The thresholds below were measured together on a real paper; measure again before changing one.

const median = (values: number[]) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const middle = (line: LineBox) => line.y + line.height / 2
const characters = (text: string) => [...text.replace(/\s/g, '')].sort().join('')
const joinRow = (row: LineBox[]) => row.map((line) => line.text.trim()).join(' ')

function sameRow(a: LineBox, b: LineBox): boolean {
  const vertical = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  const horizontal = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  return vertical >= 0.5 * Math.min(a.height, b.height) && horizontal <= 1
}

/** Top to bottom; pieces on one row are joined from left to right. */
function rows(lines: LineBox[]): string[] {
  const out: LineBox[][] = []
  for (const line of lines.slice().sort((a, b) => middle(b) - middle(a))) {
    const row = out.at(-1)
    if (row && row.every((other) => sameRow(other, line))) row.push(line)
    else out.push([line])
  }
  return out.map((row) => joinRow(row.sort((a, b) => a.x - b.x)))
}

/** Rows of a table block: the incoming order follows the cells, so only neighbours are joined. */
function keptRows(lines: LineBox[], order: Map<LineBox, number>): string[] {
  const out: LineBox[][] = []
  for (const line of lines.slice().sort((a, b) => order.get(a)! - order.get(b)!)) {
    const row = out.at(-1)
    if (row && row.every((other) => sameRow(other, line) && other.x < line.x)) row.push(line)
    else out.push([line])
  }
  return out.map(joinRow)
}

/**
 * A gutter is an x position crossed by few lines, with a real text column on each side.
 * Crossing lines (full-width titles and tables) are allowed; they separate bands later.
 */
function findGutters(lines: LineBox[], pageWidth: number): number[] {
  const wide = lines.filter((line) => line.width >= pageWidth * 0.15)
  if (wide.length === 0) return []
  const minColumn = pageWidth * 0.25
  const crossing = (x: number) => wide.filter((line) => line.x < x && line.x + line.width > x).length
  const filled = (list: LineBox[], columnWidth: number) =>
    list.length >= 5 && median(list.map((line) => line.width)) >= 0.6 * columnWidth

  const search = (from: number, to: number): number[] => {
    let best: { count: number; start: number; end: number } | undefined
    for (let x = from + minColumn; x <= to - minColumn; x++) {
      const count = crossing(x)
      if (!best || count < best.count) best = { count, start: x, end: x }
      else if (count === best.count && x - best.end <= 1) best.end = x
    }
    if (!best) return []
    const gutter = (best.start + best.end) / 2
    const left = wide.filter((line) => line.x >= from - 1 && line.x + line.width <= gutter)
    const right = wide.filter((line) => line.x >= gutter && line.x + line.width <= to + 1)
    const innerLeft = search(from, gutter)
    const innerRight = search(gutter, to)
    // Every column that is not divided further must be filled, also when only its neighbour is divided.
    if (innerLeft.length === 0 && !filled(left, gutter - from)) return []
    if (innerRight.length === 0 && !filled(right, to - gutter)) return []
    const gutters = [gutter, ...innerLeft, ...innerRight].sort((a, b) => a - b)
    const widths = [...gutters, to].map((edge, i, edges) => edge - (i ? edges[i - 1]! : from))
    if (Math.max(...widths) > 1.5 * Math.min(...widths)) return [] // table label column, sidebar
    if (left.length < 5 || right.length < 5 || left.length + right.length < best.count) return []
    return gutters
  }

  return search(Math.min(...wide.map((line) => line.x)), Math.max(...wide.map((line) => line.x + line.width)))
}

/** Running heads and feet: rows near a page edge that stand apart from the body. `fromEdge` starts at that edge. */
function marginLines(
  fromEdge: LineBox[],
  nearEdge: (line: LineBox) => boolean,
  gap: (outer: LineBox[], inner: LineBox[]) => number,
  lineHeight: number,
): LineBox[] {
  for (let i = fromEdge.length - 1; i > 0; i--) {
    const outer = fromEdge.slice(0, i)
    if (outer.every(nearEdge) && gap(outer, fromEdge.slice(i)) >= lineHeight * 0.8) return outer
  }
  return []
}

const lowest = (lines: LineBox[]) => Math.min(...lines.map((line) => line.y))
const highest = (lines: LineBox[]) => Math.max(...lines.map((line) => line.y + line.height))

/** Lines that cross a gutter, plus the pieces and small-print table rows that belong to them. */
function spanningBlocks(body: LineBox[], crosses: (line: LineBox) => boolean): Set<LineBox> {
  const spanning = body.filter(crosses)
  const joined = new Set(body.filter((line) => crosses(line) || spanning.some((other) => sameRow(other, line))))
  const bodyHeight = median(body.map((line) => line.height))
  const isSmall = (line: LineBox) => Math.abs(line.height - bodyHeight) > bodyHeight * 0.1
  for (let grew = true; grew; ) {
    grew = false
    for (const line of body) {
      if (joined.has(line) || !isSmall(line)) continue
      // Title, header, cells and notes of one table differ in height, so two heights are never compared.
      const touches = [...joined].some(
        (other) =>
          isSmall(other) &&
          Math.max(other.y - (line.y + line.height), line.y - (other.y + other.height)) < other.height * 0.5,
      )
      if (touches) {
        joined.add(line)
        grew = true
      }
    }
  }
  return joined
}

/** Returns `page.text` unchanged when no text columns are found or the boxes do not carry the same characters. */
export function orderPageText(page: PageLines): string {
  const lines = page.lines.filter((line) => line.text.trim() && line.width > 0 && line.height > 0)
  if (lines.length === 0) return page.text
  const gutters = findGutters(lines, page.box.width)
  if (gutters.length === 0) return page.text
  if (characters(lines.map((line) => line.text).join('')) !== characters(page.text)) return page.text

  const order = new Map(lines.map((line, i) => [line, i]))
  const lineHeight = median(lines.map((line) => line.height))
  const downward = lines.slice().sort((a, b) => middle(b) - middle(a))
  const head = marginLines(
    downward,
    (line) => middle(line) > page.box.y + page.box.height * 0.9,
    (outer, inner) => lowest(outer) - highest(inner),
    lineHeight,
  )
  const foot = marginLines(
    downward.slice().reverse(),
    (line) => middle(line) < page.box.y + page.box.height * 0.1,
    (outer, inner) => lowest(inner) - highest(outer),
    lineHeight,
  )
  const body = downward.filter((line) => !head.includes(line) && !foot.includes(line))

  // -1 for a line that crosses a gutter.
  const column = (line: LineBox) => {
    const start = gutters.filter((gutter) => line.x >= gutter).length
    const end = gutters.filter((gutter) => line.x + line.width > gutter).length
    return start === end ? start : -1
  }
  const joined = spanningBlocks(body, (line) => column(line) < 0)

  const out = rows(head)
  let rest = body.filter((line) => !joined.has(line))
  let block: LineBox[] = []
  const flushColumns = (list: LineBox[]) => {
    for (let c = 0; c <= gutters.length; c++) out.push(...rows(list.filter((line) => column(line) === c)))
  }
  for (const next of body.filter((line) => joined.has(line))) {
    const above = rest.filter((line) => middle(line) > middle(next) && !sameRow(line, next))
    if (above.length > 0) {
      out.push(...keptRows(block, order))
      block = []
      flushColumns(above)
      rest = rest.filter((line) => !above.includes(line))
    }
    block.push(next)
  }
  out.push(...keptRows(block, order))
  flushColumns(rest)
  out.push(...rows(foot))
  return out.join('\n')
}
