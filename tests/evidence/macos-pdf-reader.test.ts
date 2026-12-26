import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createMacosPdfReader } from '../../src/evidence/macos-pdf-reader.js'
import { makeTempDir, pdfBytes, writeInput } from './helpers.js'

// These tests start the real osascript, so they only run on macOS. Vision OCR results are never asserted.
const TIMEOUT = 30_000

test('AC-24: 3페이지 PDF를 읽으면 글자, null, 글자를 순서대로 돌려줘야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), 'mini.pdf', pdfBytes(['Fictional trial page one', '', 'Page three']))

  const pages = await createMacosPdfReader().readTextLayer(file)

  expect(pages).toEqual(['Fictional trial page one', null, 'Page three'])
})

test('파일 이름에 공백·따옴표·한글이 있어도 읽어야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), `가상 "연구" it's $HOME.pdf`, pdfBytes(['Quoted name']))

  const pages = await createMacosPdfReader().readTextLayer(file)

  expect(pages).toEqual(['Quoted name'])
})

test('AC-24: 깨진 PDF거나 파일이 없으면 예외를 던져야 한다', { timeout: TIMEOUT }, async () => {
  const dir = await makeTempDir()
  const broken = await writeInput(dir, 'broken.pdf', 'not a pdf')
  const reader = createMacosPdfReader()

  await expect(reader.readTextLayer(broken)).rejects.toThrow(/\S/)
  await expect(reader.readTextLayer(join(dir, 'none.pdf'))).rejects.toThrow(/\S/)
})

test('AC-25: 글자 추출이 제한 시간을 넘으면 시간 초과 예외를 던져야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), 'mini.pdf', pdfBytes(['Page one']))

  await expect(createMacosPdfReader({ textTimeoutMs: 1 }).readTextLayer(file)).rejects.toThrow('시간 초과')
})

test('AC-25: OCR이 제한 시간을 넘으면 시간 초과 예외를 던져야 한다', { timeout: TIMEOUT }, async () => {
  const file = await writeInput(await makeTempDir(), 'mini.pdf', pdfBytes(['']))

  await expect(createMacosPdfReader({ ocrTimeoutMs: 1 }).recognizePage(file, 0)).rejects.toThrow('시간 초과')
})
