import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { PdfReader, XmlReader } from '../../src/evidence/extract.js'
import { registerSource } from '../../src/evidence/register.js'
import type { RegisterDeps } from '../../src/evidence/register.js'
import type { SourceInput } from '../../src/evidence/source.js'
import { createEvidenceStore } from '../../src/evidence/store.js'
import { STUDY, entries, fakePdfReader, fakeXmlReader, jatsArticle, makeTempDir, pdfBytes, writeInput } from './helpers.js'

const NOW = '2026-12-26T01:02:03.000Z'
const EXPERIENCE: SourceInput = { kind: '임상 경험', person: '홍가상' }
const OTHER_STUDY: SourceInput = { ...STUDY, title: '다른 가상 연구', doi: '10.1234/other' }

async function setup(
  pdfReader: PdfReader = fakePdfReader(['지어낸 본문']),
  xmlReader: XmlReader = fakeXmlReader(jatsArticle('<p>지어낸 본문</p>')),
) {
  const root = await makeTempDir()
  const dataDir = join(root, 'data')
  const store = createEvidenceStore(dataDir)
  const deps: RegisterDeps = { store, pdfReader, xmlReader, now: () => new Date(NOW) }
  const pdf = (name: string, text = name) => writeInput(root, name, pdfBytes([text]))
  const note = (name: string, text: string) => writeInput(root, name, text)
  const expectNothingSaved = async () => {
    expect(await entries(dataDir, 'sources')).toEqual([])
    expect(await entries(dataDir, '.staging')).toEqual([])
  }
  return { root, dataDir, store, deps, pdf, note, expectNothingSaved }
}

describe('등록', () => {
  test.each(['가이드라인', '연구', '교과서'])('AC-1: %s를 모든 항목과 함께 등록하면 목록의 값이 입력과 같아야 한다', async (kind) => {
    const { store, deps, pdf } = await setup()
    const file = await pdf('source.pdf')

    const result = await registerSource(file, { ...STUDY, kind }, deps)

    const record = {
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      citation: { ...STUDY, kind },
      originalFile: 'original.pdf',
      format: 'PDF',
      readByOcr: false,
      registeredAt: NOW,
    }
    expect(result).toEqual({ status: 'registered', record, pages: { total: 1, textLayer: 1, ocr: 0, blank: 0 } })
    expect(await store.list()).toEqual([record])
  })

  test('AC-2: DOI·URL 없이 ISBN만 있는 교과서를 등록하면 저장돼야 한다', async () => {
    const { store, deps, pdf } = await setup()
    const input: SourceInput = { kind: '교과서', title: '가상 해부학', author: '홍가상', year: '2020', isbn: '978-0-00-000000-2' }

    const result = await registerSource(await pdf('book.pdf'), input, deps)

    expect(result.status).toBe('registered')
    expect((await store.list()).map((record) => record.citation)).toEqual([input])
  })

  test('AC-5: 등록 뒤 원래 파일을 지워도 사본이 처음 내용과 바이트 단위로 같아야 한다', async () => {
    const { store, deps, pdf } = await setup()
    const file = await pdf('source.pdf')
    const original = await readFile(file)

    await registerSource(file, STUDY, deps)
    await rm(file)

    const [record] = await store.list()
    expect((await readFile(store.originalPath(record!))).equals(original)).toBe(true)
  })

  test.each([
    ['note.txt', 'original.txt'],
    ['note.md', 'original.md'],
    ['NOTE.MD', 'original.md'],
  ])('AC-6: 임상 경험 %s를 person만으로 등록하면 파일 내용이 그대로 저장돼야 한다', async (name, originalFile) => {
    const { store, deps, note } = await setup()
    const text = '굴곡 시 통증이 줄었다.\n신전 운동은 유지했다.\n'

    const result = await registerSource(await note(name, text), EXPERIENCE, deps)

    expect(result.status).toBe('registered')
    const [record] = await store.list()
    expect(record).toMatchObject({ citation: EXPERIENCE, originalFile, readByOcr: false })
    expect(await store.readText(record!.id)).toEqual([{ page: 1, text, ocr: false }])
  })

  test('AC-8: 글자층이 없는 PDF를 등록하면 OCR 글이 저장되고 OCR로 읽은 자료로 표시돼야 한다', async () => {
    const { store, deps, pdf } = await setup(fakePdfReader([null], { 0: '스캔한 본문' }))

    const result = await registerSource(await pdf('scan.pdf'), STUDY, deps)

    expect(result).toMatchObject({ status: 'registered', pages: { total: 1, textLayer: 0, ocr: 1, blank: 0 } })
    const [record] = await store.list()
    expect(record!.readByOcr).toBe(true)
    expect(await store.readText(record!.id)).toEqual([{ page: 1, text: '스캔한 본문', ocr: true }])
  })

  test('AC-8: 글자층이 다 있는 PDF를 등록하면 OCR을 부르지 않고 표시도 없어야 한다', async () => {
    const reader = fakePdfReader(['본문 1', '본문 2'])
    const { store, deps, pdf } = await setup(reader)

    await registerSource(await pdf('text.pdf'), STUDY, deps)

    expect(reader.ocrCalls).toEqual([])
    expect((await store.list()).map((record) => record.readByOcr)).toEqual([false])
  })

  test('AC-20: 삭제한 자료를 같은 파일·출처로 다시 등록하면 저장돼야 한다', async () => {
    const { store, deps, pdf } = await setup()
    const file = await pdf('source.pdf')
    await registerSource(file, STUDY, deps)
    const [first] = await store.list()
    await store.remove(first!.id)

    const result = await registerSource(file, STUDY, deps)

    expect(result.status).toBe('registered')
    expect((await store.list()).map((record) => record.id)).toEqual([first!.id])
  })
})

describe('파일 형식', () => {
  const XML_FILE = `<?xml version="1.0"?>\n${jatsArticle('<p>지어낸 본문</p>')}\n`
  const FILES: [string, string, string, string | Buffer][] = [
    ['source.pdf', 'PDF', 'original.pdf', pdfBytes(['made up'])],
    ['source.xml', 'XML', 'original.xml', XML_FILE],
    ['source.txt', '텍스트', 'original.txt', '지어낸 본문'],
    ['source.md', '텍스트', 'original.md', '지어낸 본문'],
    ['SOURCE.PDF', 'PDF', 'original.pdf', pdfBytes(['made up'])],
    ['SOURCE.XML', 'XML', 'original.xml', XML_FILE],
    ['SOURCE.TXT', '텍스트', 'original.txt', '지어낸 본문'],
  ]
  const CASES = ['가이드라인', '연구', '교과서'].flatMap((kind) => FILES.map((file) => [kind, ...file] as const))

  test.each(CASES)(
    'AC-119: %s를 %s로 등록하면 형식이 %s로 저장되고 출처·글·사본이 입력과 같아야 한다',
    async (kind, name, format, originalFile, content) => {
      const { root, store, deps } = await setup()
      const file = await writeInput(root, name, content)

      const result = await registerSource(file, { ...STUDY, kind }, deps)

      const record = {
        id: expect.stringMatching(/^[0-9a-f]{64}$/),
        citation: { ...STUDY, kind },
        originalFile,
        format,
        readByOcr: false,
        registeredAt: NOW,
      }
      expect(result).toEqual({ status: 'registered', record, pages: { total: 1, textLayer: 1, ocr: 0, blank: 0 } })
      const [saved] = await store.list()
      expect(saved).toEqual(record)
      expect(await store.readText(saved!.id)).toEqual([{ page: 1, text: '지어낸 본문', ocr: false }])
      expect((await readFile(store.originalPath(saved!))).equals(await readFile(file))).toBe(true)
    },
  )

  test('AC-119: 임상 경험을 등록하면 형식이 텍스트로 저장돼야 한다', async () => {
    const { store, deps, note } = await setup()

    await registerSource(await note('note.md', '굴곡 시 통증'), EXPERIENCE, deps)

    expect((await store.list()).map((record) => record.format)).toEqual(['텍스트'])
  })

  test.each<[string, string, string | Error, string]>([
    ['JATS가 아닌 XML이면', '<html/>', '<html><body><p>made up</p></body></html>', 'JATS'],
    ['깨진 XML이면', '<article>', new Error('XML을 읽을 수 없습니다'), 'XML을 읽을 수 없습니다'],
    ['본문이 없는 JATS면', '<article/>', '<article><front></front></article>', '본문이 없'],
    ['이름 있는 엔티티가 있으면', '<article>&nbsp;</article>', jatsArticle('<p>made up</p>'), '&nbsp;'],
  ])('AC-120: %s 이유를 돌려주고 아무것도 남기지 않아야 한다', async (_name, content, canonical, reason) => {
    const { root, deps, expectNothingSaved } = await setup(undefined, fakeXmlReader(canonical))

    const result = await registerSource(await writeInput(root, 'source.xml', content), STUDY, deps)

    expect(result).toEqual({ status: 'failed', reason: expect.stringContaining(reason) })
    await expectNothingSaved()
  })

  const LITERATURE_FORMATS = '가이드라인·연구·교과서는 PDF(.pdf), JATS XML(.xml), 텍스트(.txt·.md) 파일만 받습니다'
  const EXPERIENCE_FORMATS = '임상 경험은 .txt 또는 .md 파일만 받습니다'

  test.each<[string, string, SourceInput, string]>([
    ['문헌에 .docx', 'source.docx', STUDY, LITERATURE_FORMATS],
    ['문헌에 .nxml', 'source.nxml', STUDY, LITERATURE_FORMATS],
    ['문헌에 확장자가 없는', 'source', STUDY, LITERATURE_FORMATS],
    ['임상 경험에 .xml', 'note.xml', EXPERIENCE, EXPERIENCE_FORMATS],
  ])('AC-121: %s 파일을 넣으면 받는 형식을 알려주고 저장하지 않아야 한다', async (_name, fileName, input, problem) => {
    const { root, deps, expectNothingSaved } = await setup()

    const result = await registerSource(await writeInput(root, fileName, '지어낸 글'), input, deps)

    expect(result).toEqual({ status: 'invalid', missing: [], problems: [problem] })
    await expectNothingSaved()
  })

  test.each(['source.txt', 'source.md'])('AC-122: 문헌 %s에 날짜와 병원 이름이 있어도 등록돼야 한다', async (name) => {
    const text = '2021-03-05 서울가상병원에서 모집\n45세 남성\n'
    const { store, deps, note } = await setup()

    const result = await registerSource(await note(name, text), STUDY, deps)

    if (result.status !== 'registered') throw new Error(`expected registered, got ${result.status}`)
    expect(await store.readText(result.record.id)).toEqual([{ page: 1, text, ocr: false }])
  })

  test('AC-122: UTF-8이 아니거나 빈 문헌 텍스트면 이유를 돌려주고 저장하지 않아야 한다', async () => {
    const { root, deps, expectNothingSaved } = await setup()

    const eucKr = await registerSource(await writeInput(root, 'euckr.txt', Uint8Array.of(0xb0, 0xa1)), STUDY, deps)
    const empty = await registerSource(await writeInput(root, 'empty.txt', ' \n'), STUDY, deps)

    expect(eucKr).toEqual({ status: 'failed', reason: expect.stringContaining('UTF-8') })
    expect(empty).toEqual({ status: 'failed', reason: expect.stringMatching(/\S/) })
    await expectNothingSaved()
  })

  test('같은 출처를 PDF로 등록한 뒤 XML로 등록하면 읽지 않고 중복으로 막아야 한다', async () => {
    const xmlReader = fakeXmlReader(jatsArticle('<p>지어낸 본문</p>'))
    const { root, store, deps, pdf } = await setup(undefined, xmlReader)
    await registerSource(await pdf('source.pdf'), STUDY, deps)
    const [existing] = await store.list()

    const result = await registerSource(await writeInput(root, 'source.xml', XML_FILE), STUDY, deps)

    expect(result).toEqual({ status: 'duplicate', by: 'citation', existing })
    expect(xmlReader.calls).toEqual([])
  })
})

describe('입력 거부', () => {
  test('AC-3: 출처 항목이 빠지면 빠진 이름을 모두 돌려주고 저장하지 않아야 한다', async () => {
    const { deps, pdf, expectNothingSaved } = await setup()

    const result = await registerSource(await pdf('source.pdf'), { kind: '연구', title: ' ', author: '홍가상' }, deps)

    expect(result).toMatchObject({ status: 'invalid', missing: ['제목', '연도', '식별 정보(DOI·URL·ISBN 중 하나 이상)'] })
    await expectNothingSaved()
  })

  test('AC-7: 임상 경험에 person이 없으면 누구의 경험인지를 알려주고 저장하지 않아야 한다', async () => {
    const { deps, note, expectNothingSaved } = await setup()

    const result = await registerSource(await note('note.txt', '지어낸 글'), { kind: '임상 경험' }, deps)

    expect(result).toMatchObject({ status: 'invalid', missing: ['누구의 경험인지'] })
    await expectNothingSaved()
  })

  test.each<[string, string, string | Buffer, SourceInput, RegExp[]]>([
    ['문헌에 .docx', 'source.docx', '지어낸 글', STUDY, [/pdf/i, /xml/i, /txt/i, /md/i]],
    ['문헌에 내용이 PDF가 아닌 .pdf', 'fake.pdf', 'not a pdf', STUDY, [/pdf/i]],
    ['문헌에 PDF 표시가 너무 뒤에 있는 .pdf', 'late.pdf', Buffer.concat([Buffer.alloc(2000, 32), pdfBytes(['x'])]), STUDY, [/pdf/i]],
    ['임상 경험에 .pdf', 'note.pdf', pdfBytes(['x']), EXPERIENCE, [/txt/i, /md/i]],
  ])('AC-22: %s 파일을 넣으면 받는 형식을 알려주고 저장하지 않아야 한다', async (_name, fileName, content, input, formats) => {
    const { root, deps, expectNothingSaved } = await setup()

    const result = await registerSource(await writeInput(root, fileName, content), input, deps)

    if (result.status !== 'invalid') throw new Error(`expected invalid, got ${result.status}`)
    expect(result.missing).toEqual([])
    for (const format of formats) expect(result.problems.join('\n')).toMatch(format)
    await expectNothingSaved()
  })

  test('AC-22: 확장자가 대문자이고 PDF 표시가 앞 1024바이트 안에 있으면 받아야 한다', async () => {
    const { root, store, deps } = await setup()
    const file = await writeInput(root, 'SOURCE.PDF', Buffer.concat([Buffer.alloc(500, 32), pdfBytes(['x'])]))

    const result = await registerSource(file, STUDY, deps)

    expect(result.status).toBe('registered')
    expect((await store.list()).map((record) => record.originalFile)).toEqual(['original.pdf'])
  })

  test('파일이 없거나 폴더면 failed와 이유를 돌려주고 저장하지 않아야 한다', async () => {
    const { root, deps, expectNothingSaved } = await setup()
    await mkdir(join(root, 'folder.pdf'))

    const missing = await registerSource(join(root, 'none.pdf'), STUDY, deps)
    const folder = await registerSource(join(root, 'folder.pdf'), STUDY, deps)

    expect(missing).toEqual({ status: 'failed', reason: expect.stringMatching(/\S/) })
    expect(folder).toEqual({ status: 'failed', reason: expect.stringMatching(/\S/) })
    await expectNothingSaved()
  })

  test('AC-23: UTF-8이 아니거나 빈 임상 경험이면 failed와 이유를 돌려주고 저장하지 않아야 한다', async () => {
    const { root, deps, expectNothingSaved } = await setup()

    const eucKr = await registerSource(await writeInput(root, 'euckr.txt', Uint8Array.of(0xb0, 0xa1)), EXPERIENCE, deps)
    const empty = await registerSource(await writeInput(root, 'empty.txt', ''), EXPERIENCE, deps)

    expect(eucKr).toEqual({ status: 'failed', reason: expect.stringContaining('UTF-8') })
    expect(empty).toEqual({ status: 'failed', reason: expect.stringMatching(/\S/) })
    await expectNothingSaved()
  })
})

describe('추출 실패', () => {
  test.each<[string, PdfReader, string]>([
    ['AC-10: 모든 페이지에서 글자를 못 읽으면', fakePdfReader([null, null], { 0: '', 1: '' }), '글자를 전혀 읽지 못했습니다'],
    ['AC-11: 글자 추출이 예외를 던지면', fakePdfReader(new Error('가짜 추출 고장')), '가짜 추출 고장'],
    [
      'AC-11: 뒤 페이지 OCR이 예외를 던지면',
      fakePdfReader(['본문 1', null, null], { 1: '스캔 2', 2: new Error('가짜 OCR 시간 초과') }),
      '가짜 OCR 시간 초과',
    ],
  ])('%s 이유를 돌려주고 아무것도 남기지 않아야 한다', async (_name, reader, reason) => {
    const { deps, pdf, expectNothingSaved } = await setup(reader)

    const result = await registerSource(await pdf('source.pdf'), STUDY, deps)

    expect(result).toEqual({ status: 'failed', reason: expect.stringContaining(reason) })
    await expectNothingSaved()
  })
})

describe('중복', () => {
  test('AC-12: 이름과 출처가 달라도 내용이 같은 파일이면 추출 없이 기존 자료를 돌려줘야 한다', async () => {
    const reader = fakePdfReader(['지어낸 본문'])
    const { dataDir, store, deps, pdf } = await setup(reader)
    await registerSource(await pdf('first.pdf', 'same'), STUDY, deps)
    const [existing] = await store.list()

    const result = await registerSource(await pdf('renamed.pdf', 'same'), OTHER_STUDY, deps)

    expect(result).toEqual({ status: 'duplicate', by: 'content', existing })
    expect(reader.textCalls).toHaveLength(1)
    expect(await store.list()).toEqual([existing])
    expect(await entries(dataDir, '.staging')).toEqual([])
  })

  test('AC-13: 파일이 달라도 출처가 표기만 다르고 같으면 추출 없이 기존 자료를 돌려줘야 한다', async () => {
    const reader = fakePdfReader(['지어낸 본문'])
    const { dataDir, store, deps, pdf } = await setup(reader)
    await registerSource(await pdf('first.pdf'), STUDY, deps)
    const [existing] = await store.list()
    const sameCitation: SourceInput = {
      ...STUDY,
      title: '가상  요통 운동 연구',
      doi: 'https://doi.org/10.1234/FAKE.2021.01',
      isbn: '9780000000002',
    }

    const result = await registerSource(await pdf('second.pdf'), sameCitation, deps)

    expect(result).toEqual({ status: 'duplicate', by: 'citation', existing })
    expect(reader.textCalls).toHaveLength(1)
    expect(await store.list()).toEqual([existing])
    expect(await entries(dataDir, '.staging')).toEqual([])
  })

  test('AC-14: DOI가 같아도 제목이 다르면 각각 등록돼야 한다', async () => {
    const { store, deps, pdf } = await setup()

    const first = await registerSource(await pdf('first.pdf'), STUDY, deps)
    const second = await registerSource(await pdf('second.pdf'), { ...STUDY, title: '제목만 다른 연구' }, deps)

    expect([first.status, second.status]).toEqual(['registered', 'registered'])
    expect(await store.list()).toHaveLength(2)
  })

  test('AC-15: 같은 사람의 임상 경험은 내용이 다르면 등록되고 같으면 막혀야 한다', async () => {
    const { store, deps, note } = await setup()

    const first = await registerSource(await note('a.txt', '첫째 경험'), EXPERIENCE, deps)
    const different = await registerSource(await note('b.txt', '둘째 경험'), EXPERIENCE, deps)
    const same = await registerSource(await note('c.txt', '첫째 경험'), EXPERIENCE, deps)

    if (first.status !== 'registered') throw new Error(`expected registered, got ${first.status}`)
    expect(different.status).toBe('registered')
    expect(same).toEqual({ status: 'duplicate', by: 'content', existing: first.record })
    expect(await store.list()).toHaveLength(2)
  })

  test.each<[string, string, SourceInput, 'content' | 'citation']>([
    ['같은 출처의 다른 파일', 'other', STUDY, 'citation'],
    ['같은 파일', 'slow', OTHER_STUDY, 'content'],
  ])('AC-29: 추출하는 도중 %s이 등록되면 먼저 시작한 등록은 중복이 돼야 한다', async (_name, text, input, by) => {
    const context = await setup()
    const { dataDir, store, pdf } = context
    const inner: RegisterDeps = { ...context.deps, store: createEvidenceStore(dataDir) }
    const racingReader: PdfReader = {
      async readTextLayer() {
        const result = await registerSource(await pdf('racing.pdf', text), input, inner)
        expect(result.status).toBe('registered')
        return ['느리게 읽은 본문']
      },
      async recognizePage() {
        throw new Error('must not be called')
      },
    }

    const result = await registerSource(await pdf('slow.pdf', 'slow'), STUDY, { ...context.deps, pdfReader: racingReader })

    const records = await store.list()
    expect(records).toHaveLength(1)
    expect(result).toEqual({ status: 'duplicate', by, existing: records[0] })
    expect(await entries(dataDir, '.staging')).toEqual([])
  })
})

describe('환자 정보', () => {
  test('AC-34: 환자 정보가 든 임상 경험은 찾은 목록과 함께 막히고, 고치면 등록돼야 한다', async () => {
    const { store, deps, note, expectNothingSaved } = await setup()
    const file = await note('note.txt', '김철수 님\n굴곡 시 통증\n45세 남성\n')

    const blocked = await registerSource(file, EXPERIENCE, deps)

    expect(blocked).toEqual({
      status: 'patient-info',
      findings: [
        { line: 1, kind: '이름', match: '김철수 님' },
        { line: 3, kind: '나이', match: '45세' },
      ],
    })
    await expectNothingSaved()

    const fixedText = '굴곡 시 통증\n40대 남성\n'
    const fixed = await registerSource(await note('note.txt', fixedText), EXPERIENCE, deps)

    if (fixed.status !== 'registered') throw new Error(`expected registered, got ${fixed.status}`)
    expect(await store.readText(fixed.record.id)).toEqual([{ page: 1, text: fixedText, ocr: false }])
  })

  test.each(['가이드라인', '연구', '교과서'])('AC-35: %s 본문에 날짜와 병원 이름이 있어도 등록돼야 한다', async (kind) => {
    const text = '2021-03-05 서울가상병원에서 모집'
    const { store, deps, pdf } = await setup(fakePdfReader([text]))

    const result = await registerSource(await pdf('source.pdf'), { ...STUDY, kind }, deps)

    if (result.status !== 'registered') throw new Error(`expected registered, got ${result.status}`)
    expect(await store.readText(result.record.id)).toEqual([{ page: 1, text, ocr: false }])
  })

  test('AC-35: person이 이름 모양이어도 본문에 걸리는 것이 없으면 등록돼야 한다', async () => {
    const { store, deps, note } = await setup()

    const result = await registerSource(await note('note.txt', '굴곡 시 통증'), { kind: '임상 경험', person: '김철수 님' }, deps)

    expect(result.status).toBe('registered')
    expect((await store.list()).map((record) => record.citation)).toEqual([{ kind: '임상 경험', person: '김철수 님' }])
  })
})
