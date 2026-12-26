import { describe, expect, test } from 'vitest'
import { extractPdf, extractPlainText, extractXml } from '../../src/evidence/extract.js'
import { fakePdfReader, fakeXmlReader, jatsArticle, makeTempDir, writeInput } from './helpers.js'

const PDF = '/made-up/original.pdf'

describe('extractPdf', () => {
  test('AC-8: 모든 페이지에 글자층이 있으면 OCR을 부르지 않아야 한다', async () => {
    const reader = fakePdfReader(['첫 쪽', '둘째 쪽'])

    const result = await extractPdf(PDF, reader)

    expect(result).toEqual({
      pages: [
        { page: 1, text: '첫 쪽', ocr: false },
        { page: 2, text: '둘째 쪽', ocr: false },
      ],
      readByOcr: false,
    })
    expect(reader.textCalls).toEqual([PDF])
    expect(reader.ocrCalls).toEqual([])
  })

  test('AC-8: 글자층이 없으면 OCR로 읽은 글을 돌려줘야 한다', async () => {
    const reader = fakePdfReader([null], { 0: '스캔한 글' })

    const result = await extractPdf(PDF, reader)

    expect(result).toEqual({ pages: [{ page: 1, text: '스캔한 글', ocr: true }], readByOcr: true })
  })

  test('AC-9: 글자·스캔·공백 페이지가 섞이면 필요한 페이지만 순서대로 OCR하고 페이지 번호를 유지해야 한다', async () => {
    const reader = fakePdfReader(['글자 1', null, '글자 3', ' \n\t', null], { 1: '스캔 2', 3: '스캔 4', 4: '' })

    const result = await extractPdf(PDF, reader)

    expect(result).toEqual({
      pages: [
        { page: 1, text: '글자 1', ocr: false },
        { page: 2, text: '스캔 2', ocr: true },
        { page: 3, text: '글자 3', ocr: false },
        { page: 4, text: '스캔 4', ocr: true },
        { page: 5, text: '', ocr: false },
      ],
      readByOcr: true,
    })
    expect(reader.ocrCalls).toEqual([1, 3, 4])
  })

  test('OCR을 불렀지만 공백만 읽으면 OCR로 읽은 자료로 표시하지 않아야 한다', async () => {
    const reader = fakePdfReader(['글자 1', null], { 1: ' \n ' })

    const result = await extractPdf(PDF, reader)

    expect(result).toEqual({
      pages: [
        { page: 1, text: '글자 1', ocr: false },
        { page: 2, text: '', ocr: false },
      ],
      readByOcr: false,
    })
  })

  test('AC-10: 모든 페이지에서 글자를 못 읽으면 이유와 함께 실패해야 한다', async () => {
    const reader = fakePdfReader([null, ' '], { 0: '', 1: ' ' })

    await expect(extractPdf(PDF, reader)).rejects.toThrow('글자를 전혀 읽지 못했습니다')
  })

  test('AC-11: 뒤 페이지의 OCR이 실패하면 앞 페이지를 읽었어도 전체가 실패해야 한다', async () => {
    const reader = fakePdfReader(['글자 1', null, null], { 1: '스캔 2', 2: new Error('가짜 OCR 고장') })

    await expect(extractPdf(PDF, reader)).rejects.toThrow('가짜 OCR 고장')
  })
})

describe('extractPlainText', () => {
  test('AC-6: UTF-8 글이면 줄바꿈까지 그대로 1쪽으로 돌려줘야 한다', () => {
    const text = '굴곡 시 통증이 줄었다.\n\n신전 운동은 유지했다.\n'

    expect(extractPlainText(Buffer.from(text))).toEqual({ pages: [{ page: 1, text, ocr: false }], readByOcr: false })
  })

  test('AC-23: UTF-8이 아니면 UTF-8로 저장하라는 이유로 실패해야 한다', () => {
    // "가나" in EUC-KR
    const bytes = Uint8Array.of(0xb0, 0xa1, 0xb3, 0xaa)

    expect(() => extractPlainText(bytes)).toThrow(/UTF-8/)
  })

  test.each([
    ['비어 있으면', ''],
    ['공백뿐이면', ' \r\n\t\n'],
  ])('AC-23: 내용이 %s 이유와 함께 실패해야 한다', (_name, text) => {
    expect(() => extractPlainText(Buffer.from(text))).toThrow(/\S/)
  })
})

describe('extractXml', () => {
  test('AC-118: JATS를 읽으면 글을 OCR 표시 없이 1쪽으로 돌려줘야 한다', async () => {
    const file = await writeInput(await makeTempDir(), 'article.xml', '<article/>')
    const reader = fakeXmlReader(jatsArticle('<p>First made-up line.</p><p>Second made-up line.</p>'))

    const result = await extractXml(file, reader)

    expect(result).toEqual({
      pages: [{ page: 1, text: 'First made-up line.\nSecond made-up line.', ocr: false }],
      readByOcr: false,
    })
    expect(reader.calls).toEqual([file])
  })

  test('AC-118: 허용하지 않는 엔티티가 있으면 파서를 부르지 않고 그 표기가 든 이유로 실패해야 한다', async () => {
    const file = await writeInput(await makeTempDir(), 'article.xml', jatsArticle('<p>made&nbsp;up</p>'))
    const reader = fakeXmlReader(jatsArticle('<p>madeup</p>'))

    await expect(extractXml(file, reader)).rejects.toThrow('지원하지 않는 문자 표기가 있습니다: &nbsp;')
    expect(reader.calls).toEqual([])
  })

  test('파서가 예외를 던지면 그 이유로 실패해야 한다', async () => {
    const file = await writeInput(await makeTempDir(), 'article.xml', '<article>')

    await expect(extractXml(file, fakeXmlReader(new Error('가짜 XML 고장')))).rejects.toThrow('가짜 XML 고장')
  })
})
