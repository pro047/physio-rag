import { describe, expect, test } from 'vitest'
import { orderPageText } from '../../src/evidence/page-order.js'
import type { LineBox, PageBox } from '../../src/evidence/page-order.js'

// Made-up line boxes. The origin is at the bottom left, so a smaller y is lower on the page.
const PAGE: PageBox = { x: 0, y: 0, width: 595, height: 842 }
const LEFT = { x: 55, width: 230 }
const RIGHT = { x: 310, width: 230 }
const FULL = { x: 55, width: 485 }

function line(text: string, x: number, y: number, width: number, height = 10): LineBox {
  return { text, x, y, width, height }
}

type ColumnOptions = { top?: number; step?: number; height?: number }

function column(tag: string, { x, width }: { x: number; width: number }, count: number, options: ColumnOptions = {}): LineBox[] {
  const { top = 700, step = 12, height = 10 } = options
  return Array.from({ length: count }, (_, i) => line(`${tag}${String(i + 1).padStart(2, '0')} words`, x, top - i * step, width, height))
}

const texts = (lines: LineBox[]) => lines.map((item) => item.text)

/** `text` is what PDFKit would give: the lines in the order they came. */
function order(lines: LineBox[], box = PAGE): string[] {
  return orderPageText({ text: texts(lines).join('\n'), box, lines }).split('\n')
}

const sortedChars = (text: string) => [...text.replace(/\s/g, '')].sort().join('')

describe('단 순서', () => {
  test.each([
    ['높이가 같으면', 0],
    ['높이가 반 줄 어긋나도', 6],
  ])('AC-101: 오른쪽 단이 먼저 온 2단 쪽은 두 단의 %s 왼쪽 단 전체, 오른쪽 단 전체 순서가 돼야 한다', (_name, offset) => {
    const left = column('L', LEFT, 12)
    const right = column('R', RIGHT, 12, { top: 700 - offset })

    expect(order([...right, ...left])).toEqual(texts([...left, ...right]))
  })

  test('AC-101: 두 단의 줄이 번갈아 와도 왼쪽 단 전체, 오른쪽 단 전체 순서가 돼야 한다', () => {
    const left = column('L', LEFT, 12)
    const right = column('R', RIGHT, 12)

    expect(order(left.flatMap((item, i) => [item, right[i]!]))).toEqual(texts([...left, ...right]))
  })

  test('AC-101: 쪽 상자의 원점이 0이 아니어도 단 순서가 돼야 한다', () => {
    const move = (item: LineBox) => ({ ...item, x: item.x + 100, y: item.y + 200 })
    const left = column('L', LEFT, 12).map(move)
    const right = column('R', RIGHT, 12).map(move)

    expect(order([...right, ...left], { ...PAGE, x: 100, y: 200 })).toEqual(texts([...left, ...right]))
  })

  test('AC-102: 3단 쪽은 왼쪽부터 세 단 순서가 돼야 한다', () => {
    const a = column('A', { x: 55, width: 150 }, 12)
    const b = column('B', { x: 222, width: 150 }, 12)
    const c = column('C', { x: 390, width: 150 }, 12)

    expect(order([...c, ...b, ...a])).toEqual(texts([...a, ...b, ...c]))
  })

  test('AC-103: 전체 폭 줄이 가운데 있으면 위 구획, 그 줄, 아래 구획 순서가 돼야 한다', () => {
    const upperLeft = column('L', LEFT, 8)
    const upperRight = column('R', RIGHT, 8)
    const wide = column('W', FULL, 3, { top: 590 })
    const lowerLeft = column('l', LEFT, 8, { top: 540 })
    const lowerRight = column('r', RIGHT, 8, { top: 540 })

    const result = order([...upperRight, ...lowerRight, ...wide, ...upperLeft, ...lowerLeft])

    expect(result).toEqual(texts([...upperLeft, ...upperRight, ...wide, ...lowerLeft, ...lowerRight]))
  })

  test('AC-104: 2단 쪽의 머리글은 맨 앞, 바닥글은 맨 뒤에 있어야 한다', () => {
    const left = column('L', LEFT, 12)
    const right = column('R', RIGHT, 12)
    // Each sits over or under one column only, so treating it as body text would put it between the columns.
    const header = line('Running head', 400, 800, 100)
    const footer = line('Page 7', 55, 30, 40)

    expect(order([...right, footer, header, ...left])).toEqual(texts([header, ...left, ...right, footer]))
  })
})

describe('표', () => {
  /** A table in small print of several heights. Only its header and note cross both columns. `top` is the caption's y. */
  function table(top: number): LineBox[] {
    return [
      line('Table caption', 55, top, 200, 12.1),
      line('Header row', 55, top - 12, 485, 9.9),
      line('left cell 1', 55, top - 25, 200, 10.8),
      line('left cell 2', 55, top - 37, 180, 10.8),
      line('right cell 1', 320, top - 25, 200, 10.8),
      line('right cell 2', 320, top - 37, 180, 10.8),
      line('Table note', 55, top - 49, 485, 9.9),
    ]
  }
  const body = { step: 14, height: 13.8 }

  test.each([
    ['왼쪽 단이 먼저 와도', true],
    ['오른쪽 단이 먼저 와도', false],
  ])('AC-126: 2단 본문 아래의 표는 %s 제목부터 주석까지 끊기지 않고 칸 순서가 유지돼야 한다', (_name, leftFirst) => {
    const left = column('L', LEFT, 12, body)
    const right = column('R', RIGHT, 12, body)
    const cells = table(526)

    const result = order([...(leftFirst ? [...left, ...right] : [...right, ...left]), ...cells])

    expect(result).toEqual(texts([...left, ...right, ...cells]))
  })

  test('AC-126: 2단 본문 위에 있는 표도 제목부터 주석까지 끊기지 않고 본문보다 먼저 나와야 한다', () => {
    const cells = table(720)
    const left = column('L', LEFT, 12, { ...body, top: 640 })
    const right = column('R', RIGHT, 12, { ...body, top: 640 })

    expect(order([...right, ...left, ...cells])).toEqual(texts([...cells, ...left, ...right]))
  })
})

describe('단이 없는 쪽', () => {
  const narrowPage: PageBox = { ...PAGE, width: 100 }

  test.each<[string, LineBox[], PageBox]>([
    ['한 단', column('S', FULL, 20), PAGE],
    [
      '글머리표가 있는 한 단',
      column('item', { x: 75, width: 420 }, 12).flatMap((item) => [line('*', 55, item.y, 5), item]),
      PAGE,
    ],
    [
      '짧은 표가 섞인 한 단',
      [
        ...column('S', FULL, 12),
        ...column('a', { x: 55, width: 40 }, 6, { top: 540 }),
        ...column('b', { x: 250, width: 40 }, 6, { top: 540 }),
        ...column('c', { x: 450, width: 40 }, 6, { top: 540 }),
      ],
      PAGE,
    ],
    [
      '좁은 항목 열과 넓은 설명 열로 된 표',
      [...column('label', { x: 55, width: 140 }, 12), ...column('text', { x: 210, width: 330 }, 12)],
      PAGE,
    ],
    ['줄이 네 개뿐인 두 덩이', [...column('R', RIGHT, 4), ...column('L', LEFT, 4)], PAGE],
    [
      '너비 100에 16/30/30으로 나뉜',
      [
        ...column('a', { x: 0, width: 16 }, 6),
        ...column('b', { x: 33, width: 30 }, 6),
        ...column('c', { x: 66, width: 30 }, 6),
      ],
      narrowPage,
    ],
  ])('AC-105: %s 쪽이면 text를 글자 그대로 돌려줘야 한다', (_name, lines, box) => {
    // Reversed and oddly spaced, so rebuilding the text from the boxes cannot give the same string.
    const text = ` ${texts(lines).reverse().join('  \n\n')}\n`

    expect(orderPageText({ text, box, lines })).toBe(text)
  })

  test.each(['  글만 있는 쪽\n', ''])('AC-105: 줄이 없으면 text %j를 그대로 돌려줘야 한다', (text) => {
    expect(orderPageText({ text, box: PAGE, lines: [] })).toBe(text)
  })
})

describe('글자 보존', () => {
  const left = column('L', LEFT, 12)
  const right = column('R', RIGHT, 12)

  test('AC-106: 같은 높이에 나뉜 조각은 왼쪽부터 공백 하나로 이어지고 글자가 늘거나 줄지 않아야 한다', () => {
    const pieces = [
      line('superscript end', 165, 556, 120),
      line('40', 155, 560, 8, 5),
      line('body in 2017', 55, 556, 100),
      line('bullet text', 65, 544, 220),
      line('*', 55, 544, 5),
    ]
    const lines = [...right, ...pieces, ...left]
    const text = texts(lines).join('\n')

    const result = orderPageText({ text, box: PAGE, lines })

    expect(result.split('\n')).toEqual([...texts(left), 'body in 2017 40 superscript end', '* bullet text', ...texts(right)])
    expect(sortedChars(result)).toBe(sortedChars(text))
  })

  test('AC-106: 빈 줄 상자가 섞여도 단 순서가 되고 빈 줄이 남지 않아야 한다', () => {
    const blanks = [line(' ', 55, 550, 230), line('', 310, 550, 0, 0)]

    expect(order([...right, ...blanks, ...left])).toEqual(texts([...left, ...right]))
  })

  test.each([
    ['글자가 상자에 없으면', (text: string) => `${text}\nZ`],
    ['상자에만 있는 글자가 있으면', (text: string) => text.replaceAll('L', '')],
  ])('AC-106: text의 %s text를 그대로 돌려줘야 한다', (_name, change) => {
    const lines = [...right, ...left]
    const text = change(texts(lines).join('\n'))

    expect(orderPageText({ text, box: PAGE, lines })).toBe(text)
  })
})
