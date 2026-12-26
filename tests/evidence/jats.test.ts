import { describe, expect, test } from 'vitest'
import { findCustomEntity, jatsToText } from '../../src/evidence/jats.js'
import { jatsArticle } from './helpers.js'

// Made-up articles, written as canonical XML: no DOCTYPE and no self-closing tags.
const xref = (text: string, type = 'bibr') => `<xref ref-type="${type}" rid="r1">${text}</xref>`
const paragraph = (content: string) => jatsToText(jatsArticle(`<p>${content}</p>`))

describe('참고문헌 번호', () => {
  test.each([
    ['sup 안의 xref', `2017<sup>${xref('40')}</sup>`],
    ['sup 없는 xref', `2017${xref('40')}`],
    ['xref 안의 sup', `2017${xref('<sup>40</sup>')}`],
    ['속성에 접두사가 있는 xref', '2017<xref a:ref-type="bibr">40</xref>'],
    ['요소에 접두사가 있는 xref', '2017<j:xref ref-type="bibr">40</j:xref>'],
  ])('AC-108: %s가 연도 뒤에 오면 2017[40]이 돼야 한다', (_name, content) => {
    const result = paragraph(`In ${content} it was made up.`)

    expect(result).toBe('In 2017[40] it was made up.')
    expect(result).not.toContain('201740')
  })

  test.each([
    ['범위', `Range<sup>${xref('16')}-${xref('19')}</sup>.`, 'Range[16]-[19].'],
    ['나열', `List<sup>${xref('3')},${xref('4')}</sup>.`, 'List[3],[4].'],
    ['붙어 있는 두 번호', `In 2017${xref('3')}${xref('4')}.`, 'In 2017[3][4].'],
    ['한 xref에 든 나열', `In 2017${xref('3, 4')}.`, 'In 2017[3, 4].'],
    ['숫자 각주', `In 2017${xref('2', 'fn')}.`, 'In 2017[2].'],
    ['숫자 표 각주', `In 2017${xref('2', 'table-fn')}.`, 'In 2017[2].'],
  ])('AC-108: %s이면 번호마다 구분돼야 한다', (_name, content, expected) => {
    expect(paragraph(content)).toBe(expected)
  })

  test.each([
    ['괄호 안의 나열', `Old [${xref('5')}, ${xref('6')}] list.`, 'Old [5, 6] list.'],
    ['괄호 안의 한 번호', `Old [${xref('5')}] one.`, 'Old [5] one.'],
    ['xref 안에 든 괄호', `Old ${xref('[40]')} one.`, 'Old [40] one.'],
    ['저자-연도', `Said (${xref('Kim 2019')}) once.`, 'Said (Kim 2019) once.'],
    ['표 참조', `See Table ${xref('1', 'table')}.`, 'See Table 1.'],
    ['그림 참조', `See Figure ${xref('2', 'fig')}.`, 'See Figure 2.'],
  ])('AC-109: %s는 원문 그대로여야 한다', (_name, content, expected) => {
    expect(paragraph(content)).toBe(expected)
  })

  test('AC-109: 열린 괄호 안이라도 연도에 붙은 번호는 구분돼야 한다', () => {
    const result = paragraph(`Old [in 2017${xref('7')}] one.`)

    expect(result).toBe('Old [in 2017[7]] one.')
  })
})

describe('숫자 구분', () => {
  test('AC-110: 구두점이 없는 element-citation이면 연도와 권이 붙지 않아야 한다', () => {
    const citation = '<element-citation><source>J Fake</source><year>2017</year><volume>40</volume><fpage>12</fpage></element-citation>'

    const result = jatsToText(jatsArticle('<p>Made up.</p>', `<back><ref-list><ref>${citation}</ref></ref-list></back>`))

    expect(result.split('\n')).toEqual(['Made up.', 'J Fake 2017 40 12'])
  })

  test('mixed-citation의 항목이 공백 없이 이어지면 저자와 식별자를 띄워야 한다', () => {
    const name = (surname: string, given: string) => `<name><surname>${surname}</surname><given-names>${given}</given-names></name>`
    const citation = [
      `<mixed-citation><person-group>${name('Fake', 'A')}${name('Made', 'B')}</person-group> <article-title>Up.</article-title> `,
      '<year>2020</year>;<volume>8</volume>:<fpage>299</fpage>.',
      '<pub-id pub-id-type="doi">10.1234/fake.175</pub-id><pub-id pub-id-type="pmid">12345678</pub-id><pub-id pub-id-type="pmcid">PMC7654321</pub-id></mixed-citation>',
    ].join('')

    const result = jatsToText(jatsArticle('<p>Made up.</p>', `<back><ref-list><ref>${citation}</ref></ref-list></back>`))

    expect(result.split('\n')).toEqual(['Made up.', 'Fake A Made B Up. 2020;8:299. 10.1234/fake.175 12345678 PMC7654321'])
  })

  test('참고문헌 제목 안의 서식 요소가 이어지면 띄우지 않아야 한다', () => {
    const citation = '<mixed-citation><article-title>H<sub>2</sub><italic>x</italic></article-title> <italic>J</italic><bold>F</bold></mixed-citation>'

    const result = jatsToText(jatsArticle('<p>Made up.</p>', `<back><ref-list><ref>${citation}</ref></ref-list></back>`))

    expect(result.split('\n')).toEqual(['Made up.', 'H2x JF'])
  })

  test('AC-110: 숫자 뒤의 위첨자 숫자면 앞 숫자와 구분돼야 한다', () => {
    expect(paragraph('About 10<sup>2</sup> steps.')).toBe('About 10^2 steps.')
  })

  test('수식에 MathML과 TeX가 함께 있으면 MathML만 토큰을 띄워 넣어야 한다', () => {
    const math = '<math><mi>x</mi><mn>2</mn><mn>3</mn></math>'

    const result = paragraph(`Let <inline-formula><alternatives><tex-math>\\begin</tex-math>${math}</alternatives></inline-formula> be.`)

    expect(result).toBe('Let x 2 3 be.')
  })
})

describe('글의 구조', () => {
  test('AC-111: 제목, 초록, 본문, 참고문헌 순서로 문단·목록 항목·표의 행이 각각 한 줄이어야 한다', () => {
    const front = [
      '<front><journal-meta><journal-title>Journal of Nothing</journal-title></journal-meta><article-meta>',
      '<title-group><article-title>Made-up <italic>title</italic></article-title></title-group>',
      '<contrib-group><contrib><name><surname>Nobody</surname></name></contrib></contrib-group>',
      '<abstract><p>Short abstract.</p></abstract></article-meta></front>',
    ].join('\n')
    const body = [
      '<body><sec><title>Intro</title>',
      '<p>First\n   paragraph &lt;5 &amp; more, &amp;lt; stays.</p><p>Second paragraph.</p>',
      '<list><list-item><p>item one</p></list-item><list-item><p>item two</p></list-item></list>',
      '<table-wrap><caption><p>Made-up caption</p></caption><table>',
      '<thead><tr><th>Group</th><th>Mean</th></tr></thead><tbody><tr><td>Fake</td><td>17</td></tr></tbody>',
      '</table></table-wrap></sec></body>',
    ].join('\n')
    const back = '<back><ref-list><title>References</title><ref><mixed-citation>Fake A. Trial. 2018;4:1-2.</mixed-citation></ref></ref-list></back>'

    const result = jatsToText(`<article>${front}${body}${back}</article>`)

    expect(result.split('\n')).toEqual([
      'Made-up title',
      'Short abstract.',
      'Intro',
      'First paragraph <5 & more, &lt; stays.',
      'Second paragraph.',
      'item one',
      'item two',
      'Made-up caption',
      'Group | Mean',
      'Fake | 17',
      'References',
      'Fake A. Trial. 2018;4:1-2.',
    ])
  })

  test('AC-111: 표에 빈 칸이 있으면 칸의 자리가 남아야 한다', () => {
    const row = (...cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`

    const result = jatsToText(jatsArticle(`<table-wrap><table><tbody>${row('a', '', 'c')}${row('', 'b', 'c')}</tbody></table></table-wrap>`))

    const cells = result.split('\n').map((line) => line.split('|').map((cell) => cell.trim()))
    expect(cells).toEqual([['a', '', 'c'], ['', 'b', 'c']])
  })

  test('그림 파일은 빼고 캡션은 넣으며 처리 명령은 글에 넣지 않아야 한다', () => {
    const figure = '<fig><caption><p>Figure caption</p></caption><graphic xlink:href="fake.jpg"></graphic></fig>'

    expect(jatsToText(jatsArticle(`<p>Before<?made up > marker?> after.</p>${figure}`)).split('\n')).toEqual(['Before after.', 'Figure caption'])
  })
})

describe('받지 않는 XML', () => {
  test.each([
    ['루트가 article이 아니면', '<html><front></front><body><p>made up</p></body></html>'],
    ['article에 front가 없으면', '<article><body><p>made up</p></body></article>'],
    ['front가 바로 아래에 없으면', '<article><body><front></front><p>made up</p></body></article>'],
  ])('AC-112: %s JATS가 아니라는 이유로 실패해야 한다', (_name, xml) => {
    expect(() => jatsToText(xml)).toThrow('JATS')
  })

  test.each([
    ['body가 없으면', ''],
    ['body가 비어 있으면', '<body></body>'],
    ['body에 공백뿐이면', '<body> \n <p> </p></body>'],
    ['body에 그림 파일뿐이면', '<body><fig><graphic></graphic></fig></body>'],
  ])('AC-113: 초록만 있고 %s 본문이 없다는 이유로 실패해야 한다', (_name, body) => {
    const front = '<front><article-meta><abstract><p>Only an abstract.</p></abstract></article-meta></front>'

    expect(() => jatsToText(`<article>${front}${body}</article>`)).toThrow('본문이 없')
  })
})

describe('findCustomEntity', () => {
  const NBSP = '<article><p>made&nbsp;up</p></article>'

  test.each<[string, Uint8Array, string]>([
    ['UTF-8 파일의 &nbsp;', Buffer.from(NBSP), '&nbsp;'],
    ['UTF-16LE 파일의 &nbsp;', Buffer.from(`\ufeff${NBSP}`, 'utf16le'), '&nbsp;'],
    ['UTF-16BE 파일의 &nbsp;', Buffer.from(`\ufeff${NBSP}`, 'utf16le').swap16(), '&nbsp;'],
    ['DOCTYPE에서 정의한 엔티티', Buffer.from('<!DOCTYPE a [<!ENTITY e SYSTEM "none.txt">]><a>&e;</a>'), '&e;'],
    ['다른 엔티티를 부풀리는 정의', Buffer.from('<!DOCTYPE a [<!ENTITY x "xx"><!ENTITY y "&x;&x;">]><a>&y;</a>'), '&x;'],
    ['허용된 엔티티 뒤의 엔티티', Buffer.from('<a>&amp; &#160; &alpha; &beta;</a>'), '&alpha;'],
  ])('AC-114: %s가 있으면 처음 것을 돌려줘야 한다', (_name, bytes, expected) => {
    expect(findCustomEntity(bytes)).toBe(expected)
  })

  test.each([
    ['기본 5개', '<a>&amp; &lt; &gt; &quot; &apos; &amp;nbsp;</a>'],
    ['숫자 참조', '<a>&#160; &#xA0;</a>'],
    ['CDATA 안의 표기', '<a><![CDATA[&nbsp;]]></a>'],
    ['주석 안의 표기', '<a><!-- &nbsp; --></a>'],
    ['처리 명령 안의 표기', '<a><?made up &nbsp; ?></a>'],
    ['빈 파일', ''],
  ])('AC-114: %s만 있으면 찾지 않아야 한다', (_name, xml) => {
    expect(findCustomEntity(Buffer.from(xml))).toBeUndefined()
  })
})
