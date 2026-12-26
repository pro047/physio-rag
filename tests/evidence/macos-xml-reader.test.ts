import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createMacosXmlReader } from '../../src/evidence/macos-xml-reader.js'
import { makeTempDir, writeInput } from './helpers.js'

// These tests start the real osascript, so they only run on macOS.
const TIMEOUT = 30_000

test('AC-115: DOCTYPE·주석·CDATA·숫자 참조가 든 XML을 읽으면 모두 풀린 XML을 돌려줘야 한다', { timeout: TIMEOUT }, async () => {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving and Interchange DTD v1.3 20210610//EN" "JATS-archivearticle1-3.dtd">',
    '<article><front/><body><!-- hidden --><p>한글 &#x3b1; <![CDATA[a<b & c]]></p></body></article>',
  ].join('\n')
  const file = await writeInput(await makeTempDir(), 'article.xml', xml)

  const result = await createMacosXmlReader().readCanonical(file)

  expect(result.trim()).toBe('<article><front></front><body><p>한글 α a&lt;b &amp; c</p></body></article>')
})

test('AC-115: 파일 이름에 공백·따옴표·한글이 있어도 읽어야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), `가상 "논문" it's $HOME.xml`, '<article><p>made up</p></article>')

  expect((await createMacosXmlReader().readCanonical(file)).trim()).toBe('<article><p>made up</p></article>')
})

test('요소 사이에 공백만 있으면 그 공백을 남겨야 한다', { timeout: TIMEOUT }, async () => {
  const xml = '<article><p>one <italic>two</italic> <bold>three</bold></p></article>'
  const file = await writeInput(await makeTempDir(), 'article.xml', xml)

  const result = await createMacosXmlReader().readCanonical(file)

  expect(result.trim()).toBe(xml)
})

test('UTF-8이 아니어도 XML 선언의 인코딩대로 읽어야 한다', { timeout: TIMEOUT }, async () => {
  const bytes = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><article><p>caf\u00e9</p></article>', 'latin1')
  const file = await writeInput(await makeTempDir(), 'latin1.xml', bytes)

  expect((await createMacosXmlReader().readCanonical(file)).trim()).toBe('<article><p>caf\u00e9</p></article>')
})

test.each([
  ['깨진 XML이면', '<article><p>made up</article>'],
  ['빈 파일이면', ''],
  ['XML이 아니면', 'not xml'],
])('AC-116: %s 읽을 수 없다는 예외를 던져야 한다', { timeout: TIMEOUT }, async (_name, content) => {
  const file = await writeInput(await makeTempDir(), 'broken.xml', content)

  await expect(createMacosXmlReader().readCanonical(file)).rejects.toThrow('XML을 읽을 수 없습니다')
})

test('AC-116: 파일이 없으면 예외를 던져야 한다', { timeout: TIMEOUT }, async () => {
  const file = join(await makeTempDir(), 'none.xml')

  await expect(createMacosXmlReader().readCanonical(file)).rejects.toThrow(/XML/)
})

test('AC-116: 제한 시간을 넘으면 시간 초과 예외를 던져야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), 'article.xml', '<article/>')

  await expect(createMacosXmlReader({ timeoutMs: 1 }).readCanonical(file)).rejects.toThrow('시간 초과')
})
