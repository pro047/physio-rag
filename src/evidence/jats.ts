type XmlElement = { name: string; attrs: Record<string, string>; children: XmlNode[] }
type XmlNode = XmlElement | string
type Context = { row?: XmlElement[]; cell?: boolean; ref?: boolean; element?: boolean }

const BUILT_IN = ['amp', 'lt', 'gt', 'quot', 'apos']

/** First named entity reference other than amp, lt, gt, quot, apos (e.g. "&nbsp;"); undefined when there is none. */
export function findCustomEntity(bytes: Uint8Array): string | undefined {
  // Dropping NUL bytes makes UTF-16 files readable by the same ASCII pattern.
  const raw = Buffer.from(bytes).toString('latin1').replace(/\0/g, '')
  for (const match of raw.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|&([^\s&;#<]+);/g)) {
    if (match[1] && !BUILT_IN.includes(match[1])) return match[0]
  }
  return undefined
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' }

const decode = (value: string) =>
  value.replace(/&(?:#x([0-9A-Fa-f]+)|(amp|lt|gt|quot));/g, (_, hex?: string, name?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : ENTITIES[name!]!,
  )

const localName = (name: string) => name.replace(/^.*:/, '')

/** Reads canonical XML only, which is already known to be well-formed. */
function parse(xml: string): XmlElement | undefined {
  const root: XmlElement = { name: '', attrs: {}, children: [] }
  const stack = [root]
  for (const match of xml.matchAll(/<\?[\s\S]*?\?>|<\/[^>]+>|<([^\s>]+)((?:\s+[^\s=]+="[^"]*")*)\s*>|([^<]+)/g)) {
    const [token, tag, attributes, content] = match
    if (tag) {
      const attrs = Object.fromEntries(
        [...attributes!.matchAll(/([^\s=]+)="([^"]*)"/g)].map((found) => [localName(found[1]!), decode(found[2]!)]),
      )
      const element: XmlElement = { name: localName(tag), attrs, children: [] }
      stack.at(-1)!.children.push(element)
      stack.push(element)
    } else if (content) stack.at(-1)!.children.push(decode(content))
    else if (token.startsWith('</')) stack.pop()
  }
  return elements(root)[0]
}

const elements = (parent: XmlElement) => parent.children.filter((child) => typeof child !== 'string')
const child = (parent: XmlElement | undefined, name: string) => parent && elements(parent).find((e) => e.name === name)

const BLOCK = new Set(
  ('p title subtitle article-title sec abstract trans-abstract list list-item def-list def-item disp-quote ' +
    'disp-formula disp-formula-group boxed-text fig fig-group table-wrap table-wrap-foot caption tr ref ack app fn ' +
    'verse-group verse-line speech statement body back supplementary-material attrib sub-article response kwd-group').split(' '),
)
// Parts of a mixed-citation that publishers often write with nothing between them.
const CITATION_PARTS = new Set(['mixed-citation', 'person-group', 'name', 'string-name'])
const FORMATTING = new Set(['italic', 'bold', 'sup', 'sub', 'underline', 'sc'])
const SKIP = new Set(['graphic', 'inline-graphic', 'media', 'object-id', 'processing-meta', 'tex-math'])

const flat = (node: XmlNode): string => (typeof node === 'string' ? node : node.children.map(flat).join(''))

const mathTokens = (node: XmlNode): string =>
  typeof node === 'string'
    ? node.trim()
    : node.children
        .filter((c) => typeof c === 'string' || (c.name !== 'annotation' && c.name !== 'annotation-xml'))
        .map(mathTokens)
        .filter(Boolean)
        .join(' ')

function createRenderer() {
  // `line` is only the current line, so the end-of-line checks stay cheap on long documents.
  let line = ''
  const lines: string[] = []

  const newLine = () => {
    if (line.trim()) lines.push(line.trim())
    line = ''
  }
  const text = (value: string) => {
    let next = value.replace(/[\s\u00a0]+/g, ' ')
    if (/(^|\s)$/.test(line)) next = next.trimStart()
    line += next
  }

  const walk = (node: XmlNode, context: Context): void => {
    if (typeof node === 'string') return text(node)
    if (SKIP.has(node.name)) return
    const each = (next = context) => node.children.forEach((c) => walk(c, next))

    if (node.name === 'xref' && /^(bibr|fn|table-fn)$/.test(node.attrs['ref-type'] ?? '')) {
      const label = flat(node).replace(/\s+/g, ' ').trim()
      if (!/^\d[\d\s,;–-]*[a-z]?$/.test(label)) return each()
      const bracketed = line.lastIndexOf('[') > line.lastIndexOf(']') && /[[,;–\s-]$/.test(line)
      return text(bracketed ? label : `[${label}]`)
    }
    const holdsXref = elements(node).some((c) => c.name === 'xref')
    if (node.name === 'sup' && /\d$/.test(line) && /^\s*[\d−-]/.test(flat(node)) && !holdsXref) {
      line += '^'
      return each()
    }
    if (node.name === 'alternatives') {
      const options = elements(node)
      const picked = options.find((c) => c.name === 'math') ?? options.find((c) => !SKIP.has(c.name))
      if (picked) walk(picked, context)
      return
    }
    if (node.name === 'math') return text(` ${mathTokens(node)} `)
    if (node.name === 'td' || node.name === 'th') {
      if (node !== context.row?.[0]) line = `${line.replace(/ +$/, '')} | `
      return each({ ...context, cell: true })
    }
    if (node.name === 'break') return text(' ')
    if (node.name === 'label') {
      each()
      return text(' ')
    }

    // Inside a reference the article title is part of the sentence; inside a cell everything stays on the row.
    const isBlock = BLOCK.has(node.name) && !(context.ref && node.name === 'article-title') && !context.cell
    if (isBlock) newLine()
    if (context.cell && BLOCK.has(node.name)) text(' ')
    const next: Context =
      node.name === 'tr' ? { ...context, row: elements(node) }
      : node.name === 'ref' ? { ...context, ref: true }
      : context
    // element-citation carries no punctuation, so its parts are separated here.
    if (node.name === 'element-citation' || (context.element && elements(node).length > 0)) {
      node.children.forEach((c) => {
        walk(c, { ...next, element: true })
        text(' ')
      })
    } else if (context.ref && CITATION_PARTS.has(node.name)) {
      node.children.forEach((c, index) => {
        const previous = node.children[index - 1]
        const isPart = typeof c !== 'string' && !FORMATTING.has(c.name)
        const afterPart = previous !== undefined && typeof previous !== 'string' && !FORMATTING.has(previous.name)
        const isIdentifier = isPart && (c.name === 'pub-id' || c.name === 'ext-link')
        if (isPart && (afterPart || (isIdentifier && !/[([]$/.test(line)))) text(' ')
        walk(c, next)
      })
    } else each(next)
    if (isBlock) newLine()
  }

  return {
    add(node: XmlElement) {
      walk(node, {})
      newLine()
    },
    lines,
  }
}

type Renderer = ReturnType<typeof createRenderer>

function renderArticle(article: XmlElement, renderer: Renderer): void {
  const meta = child(child(article, 'front'), 'article-meta') ?? child(article, 'front-stub')
  const titles = child(meta, 'title-group')
  const parts = elements(article)
  for (const e of titles ? elements(titles) : []) {
    if (e.name === 'article-title' || e.name === 'subtitle') renderer.add(e)
  }
  for (const e of meta ? elements(meta) : []) {
    if (e.name === 'abstract' || e.name === 'trans-abstract') renderer.add(e)
  }
  for (const name of ['body', 'back', 'floats-group']) {
    for (const e of parts) if (e.name === name) renderer.add(e)
  }
  for (const e of parts) if (e.name === 'sub-article' || e.name === 'response') renderArticle(e, renderer)
}

function hasText(body: XmlElement): boolean {
  const renderer = createRenderer()
  renderer.add(body)
  // Cell separators of an empty table are not text.
  return renderer.lines.some((line) => line.replace(/[|\s]/g, ''))
}

/** Throws when the root is not a JATS article or the article has no body. */
export function jatsToText(canonicalXml: string): string {
  const article = parse(canonicalXml)
  if (article?.name !== 'article' || !child(article, 'front')) throw new Error('JATS 형식의 XML이 아닙니다')
  const body = child(article, 'body')
  if (!body || !hasText(body)) throw new Error('본문이 없는 XML입니다')
  const renderer = createRenderer()
  renderArticle(article, renderer)
  return renderer.lines.join('\n')
}
