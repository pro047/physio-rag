export const EVIDENCE_KINDS = ['가이드라인', '연구', '교과서', '임상 경험'] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

export type SourceInput = {
  kind?: string; title?: string; author?: string; year?: string
  doi?: string; url?: string; isbn?: string; person?: string
}
export type PublishedCitation = {
  kind: '가이드라인' | '연구' | '교과서'
  title: string; author: string; year: string
  doi?: string; url?: string; isbn?: string
}
export type ExperienceCitation = { kind: '임상 경험'; person: string }
export type Citation = PublishedCitation | ExperienceCitation

export type SourceFormat = 'PDF' | 'XML' | '텍스트'
export type SourceRecord = {
  id: string              // SHA-256 hex of the stored file
  citation: Citation
  originalFile: string    // 'original.pdf' | 'original.xml' | 'original.txt' | 'original.md'
  format: SourceFormat
  readByOcr: boolean
  registeredAt: string    // ISO 8601
}
export type PageText = { page: number; text: string; ocr: boolean } // page starts at 1

export type ValidationResult =
  | { ok: true; citation: Citation }
  | { ok: false; missing: string[]; problems: string[] }

const PUBLISHED_ONLY = ['title', 'author', 'year', 'doi', 'url', 'isbn'] as const

export function validateInput(input: SourceInput): ValidationResult {
  const value = (key: keyof SourceInput) => input[key]?.trim() || undefined
  const kind = value('kind')
  const person = value('person')
  const title = value('title')
  const author = value('author')
  const year = value('year')
  const identifiers: { doi?: string; url?: string; isbn?: string } = {}
  for (const key of ['doi', 'url', 'isbn'] as const) {
    const found = value(key)
    if (found) identifiers[key] = found
  }

  const missing: string[] = []
  const problems: string[] = []
  const requirePublished = () => {
    if (!title) missing.push('제목')
    if (!author) missing.push('저자/기관')
    if (!year) missing.push('연도')
    if (Object.keys(identifiers).length === 0) missing.push('식별 정보(DOI·URL·ISBN 중 하나 이상)')
  }

  if (!kind) {
    missing.push('근거 종류')
    if (!person) requirePublished()
  } else if (kind === '임상 경험') {
    if (!person) missing.push('누구의 경험인지')
    const extra = PUBLISHED_ONLY.filter((key) => value(key))
    if (extra.length > 0) {
      problems.push(`임상 경험에는 쓸 수 없는 옵션입니다: ${extra.map((key) => `--${key}`).join(', ')}`)
    }
  } else if (kind === '가이드라인' || kind === '연구' || kind === '교과서') {
    requirePublished()
    if (person) problems.push(`${kind}에는 쓸 수 없는 옵션입니다: --person`)
  } else {
    problems.push(`근거 종류는 ${EVIDENCE_KINDS.join(', ')} 중 하나여야 합니다`)
  }

  if (missing.length > 0 || problems.length > 0) return { ok: false, missing, problems }
  if (kind === '임상 경험') return { ok: true, citation: { kind, person: person! } }
  return {
    ok: true,
    citation: { kind: kind as PublishedCitation['kind'], title: title!, author: author!, year: year!, ...identifiers },
  }
}

/** Normalization used only for comparison; stored values are left as typed. */
function fold(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim()
}

function comparisonKey(citation: PublishedCitation): string {
  const text = (value: string) => fold(value).toLowerCase()
  return JSON.stringify([
    text(citation.title),
    text(citation.author),
    text(citation.year),
    text(citation.doi ?? '').replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)\s*/, ''),
    fold(citation.url ?? ''), // URL paths can be case sensitive
    text(citation.isbn ?? '').replace(/[- ]/g, ''),
  ])
}

export function isSameCitation(a: Citation, b: Citation): boolean {
  if (a.kind === '임상 경험' || b.kind === '임상 경험') return false
  return comparisonKey(a) === comparisonKey(b)
}
