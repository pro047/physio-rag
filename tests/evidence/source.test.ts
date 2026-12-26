import { describe, expect, test } from 'vitest'
import { isSameCitation, validateInput } from '../../src/evidence/source.js'
import type { Citation, PublishedCitation, SourceInput } from '../../src/evidence/source.js'
import { STUDY } from './helpers.js'

const IDENTIFIER = '식별 정보(DOI·URL·ISBN 중 하나 이상)'
const CITATION: PublishedCitation = {
  kind: '연구',
  title: 'Fake Back Pain Trial',
  author: '홍가상',
  year: '2021',
  doi: '10.1234/fake.abc',
  url: 'https://example.com/Fake',
  isbn: '9780000000002',
}

describe('validateInput', () => {
  test.each(['가이드라인', '연구', '교과서'])('AC-1: %s의 모든 항목이 있으면 입력한 값을 그대로 돌려줘야 한다', (kind) => {
    const result = validateInput({ ...STUDY, kind })

    expect(result).toEqual({ ok: true, citation: { ...STUDY, kind } })
  })

  test('앞뒤 공백이 있으면 지우고, 공백뿐인 식별 정보는 저장하지 않아야 한다', () => {
    const result = validateInput({ kind: ' 교과서 ', title: '  가상  해부학 ', author: ' 홍가상 ', year: ' 2020 ', doi: '  ', isbn: ' 978-0 ' })

    expect(result).toEqual({
      ok: true,
      citation: { kind: '교과서', title: '가상  해부학', author: '홍가상', year: '2020', isbn: '978-0' },
    })
  })

  test.each<[string, SourceInput, string[]]>([
    ['근거 종류', { ...STUDY, kind: undefined }, ['근거 종류']],
    ['제목', { ...STUDY, title: undefined }, ['제목']],
    ['저자/기관', { ...STUDY, author: undefined }, ['저자/기관']],
    ['연도', { ...STUDY, year: undefined }, ['연도']],
    ['식별 정보', { ...STUDY, doi: undefined, url: undefined, isbn: undefined }, [IDENTIFIER]],
    ['누구의 경험인지', { kind: '임상 경험' }, ['누구의 경험인지']],
    ['공백뿐인 제목·식별 정보', { ...STUDY, title: ' \t', doi: ' ', url: '', isbn: '  ' }, ['제목', IDENTIFIER]],
    ['공백뿐인 근거 종류', { ...STUDY, kind: '  ' }, ['근거 종류']],
    ['공백뿐인 경험자', { kind: '임상 경험', person: '  ' }, ['누구의 경험인지']],
    ['종류를 뺀 전부', { kind: '연구' }, ['제목', '저자/기관', '연도', IDENTIFIER]],
    ['전부', {}, ['근거 종류', '제목', '저자/기관', '연도', IDENTIFIER]],
    ['person만 있을 때의 근거 종류', { person: '홍가상' }, ['근거 종류']],
  ])('AC-3: %s이(가) 빠지면 빠진 이름을 모두 정해진 순서로 돌려줘야 한다', (_name, input, missing) => {
    const result = validateInput(input)

    expect(result).toMatchObject({ ok: false, missing })
  })

  test('AC-4: 네 가지 밖의 근거 종류면 허용 값 네 개를 한 문장에 담아 거부해야 한다', () => {
    const result = validateInput({ ...STUDY, kind: '블로그' })

    if (result.ok) throw new Error('must be rejected')
    const sentence = result.problems.find((problem) =>
      ['가이드라인', '연구', '교과서', '임상 경험'].every((kind) => problem.includes(kind)),
    )
    expect(sentence).toBeDefined()
  })

  test.each<[string, SourceInput]>([
    ['가이드라인에 person', { ...STUDY, kind: '가이드라인', person: '홍가상' }],
    ['연구에 person', { ...STUDY, person: '홍가상' }],
    ['교과서에 person', { ...STUDY, kind: '교과서', person: '홍가상' }],
    ['임상 경험에 title', { kind: '임상 경험', person: '홍가상', title: '제목' }],
    ['임상 경험에 author', { kind: '임상 경험', person: '홍가상', author: '저자' }],
    ['임상 경험에 year', { kind: '임상 경험', person: '홍가상', year: '2020' }],
    ['임상 경험에 doi', { kind: '임상 경험', person: '홍가상', doi: '10.1234/x' }],
    ['임상 경험에 url', { kind: '임상 경험', person: '홍가상', url: 'https://example.com' }],
    ['임상 경험에 isbn', { kind: '임상 경험', person: '홍가상', isbn: '978-0' }],
  ])('AC-4: %s 옵션을 주면 버리지 않고 거부해야 한다', (_name, input) => {
    const result = validateInput(input)

    if (result.ok) throw new Error('must be rejected')
    expect(result.missing).toEqual([])
    expect(result.problems.join('')).toMatch(/\S/)
  })
})

describe('isSameCitation', () => {
  test.each<[string, Partial<PublishedCitation>]>([
    ['모두 같음', {}],
    ['제목의 대소문자·공백', { title: ' fake  BACK pain trial ' }],
    ['저자의 한글 자모 분리(NFD)', { author: '홍가상'.normalize('NFD') }],
    ['https://doi.org/ 앞부분', { doi: 'https://doi.org/10.1234/FAKE.abc' }],
    ['http://doi.org/ 앞부분', { doi: 'http://doi.org/10.1234/fake.abc' }],
    ['https://dx.doi.org/ 앞부분', { doi: 'https://dx.doi.org/10.1234/fake.abc' }],
    ['http://dx.doi.org/ 앞부분', { doi: 'http://dx.doi.org/10.1234/fake.abc' }],
    ['doi: 앞부분', { doi: 'doi:10.1234/fake.abc' }],
    ['ISBN 하이픈·공백', { isbn: '978-0-00 000000-2' }],
    ['근거 종류', { kind: '가이드라인' }],
  ])('AC-13: %s만 다르면 같은 출처로 봐야 한다', (_name, change) => {
    const other: Citation = { ...CITATION, ...change }

    expect(isSameCitation(CITATION, other)).toBe(true)
    expect(isSameCitation(other, CITATION)).toBe(true)
  })

  test.each<[string, Partial<PublishedCitation>]>([
    ['제목(DOI는 같음)', { title: 'Another Fake Trial' }],
    ['저자/기관', { author: '김가상' }],
    ['연도', { year: '2022' }],
    ['DOI', { doi: '10.1234/other' }],
    ['URL', { url: 'https://example.com/other' }],
    ['URL 경로의 대소문자', { url: 'https://example.com/fake' }],
    ['ISBN', { isbn: '9780000000003' }],
    ['한쪽에만 있는 DOI', { doi: undefined }],
    ['한쪽에만 있는 URL', { url: undefined }],
    ['한쪽에만 있는 ISBN', { isbn: undefined }],
  ])('AC-14: %s이(가) 다르면 다른 출처로 봐야 한다', (_name, change) => {
    const other: Citation = { ...CITATION, ...change }

    expect(isSameCitation(CITATION, other)).toBe(false)
    expect(isSameCitation(other, CITATION)).toBe(false)
  })

  test('AC-15: 한쪽이라도 임상 경험이면 사람이 같아도 다른 출처로 봐야 한다', () => {
    const experience: Citation = { kind: '임상 경험', person: '홍가상' }

    expect(isSameCitation(experience, { ...experience })).toBe(false)
    expect(isSameCitation(experience, CITATION)).toBe(false)
    expect(isSameCitation(CITATION, experience)).toBe(false)
  })
})
