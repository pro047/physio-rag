export type PatientInfoKind = '이름' | '나이' | '날짜' | '병원' | '연락처·번호'
export type PatientInfoFinding = { line: number; kind: PatientInfoKind; match: string } // line starts at 1

type Rule = [PatientInfoKind, RegExp, ((match: RegExpExecArray) => boolean)?]

// The rule values are the ones measured in the design experiment; changing them invalidates that measurement.
const S1 = '김이박최정강조윤장임한오서신권황안송류유홍전고문손양배백허남심노하곽성차주우구민나진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용'
const SUR = `(?:남궁|황보|제갈|선우|독고|사공|서문|[${S1}])`
const NOT_NAME = new Set(['선생','어머','원장','고객','마음','임산부','강직성','신경성','오십견','고위험','비수술','전문의','하지의','이주민','인공관','이야기','양하지','고혈압','편마비','유연성','안정성','지구력','이상근','장요근','기립근','소둔근','전거근','신경근'])
const NOT_NAME_END = /[한된적증통염절층병부]$/
const STAFF = /(?:선생|원장|과장|실장|팀장|부장|교수|의사|치료사|간호사)$/
const GENERIC = /국회|국립|사립|시립|도립|대학교|대학|상급|종합|지역|동네|근처|개인|전문|요양|한방|재활|척추|관절|통증|정형외과|신경외과|재활의학과|통증의학과|일반|다른|여러|같은|해당|이전|기존|협력|1차|2차|3차|대형|소형|중소/g
const RULES: Rule[] = [
  ['이름', new RegExp(`(?<![가-힣])(${SUR}[가-힣]{1,2})\\s?(?:님|씨)(?=$|[^가-힣]|[은는이가을를의도과와께에])`, 'g'), m => !NOT_NAME.has(m[1]!) && !STAFF.test(m[1]!)],
  ['이름', new RegExp(`(?<![가-힣])(${SUR}[가-힣]{2})\\s?환자(?=$|[^가-힣]|[은는이가을를의도과와께에])`, 'g'), m => !NOT_NAME.has(m[1]!) && !NOT_NAME_END.test(m[1]!)],
  ['이름', new RegExp(`(?<![가-힣])환자\\s?:?\\s?(${SUR}[가-힣]{2})(?=[은는이가을를의,(]|\\s*$)`, 'g'), m => !NOT_NAME.has(m[1]!) && !NOT_NAME_END.test(m[1]!)],
  ['이름', new RegExp(`(?<![가-힣])(${SUR}[가-힣]{1,2})\\s?[(/]\\s?(?:남자|여자|남성|여성|남|여|M|F)(?=[\\s,/)]|$)`, 'g'), m => !NOT_NAME.has(m[1]!)],
  ['이름', /^\s*(?:[-*•]\s*)?(?:환자\s?)?(?:이름|성명|환자명)\s*:\s*([가-힣]{2,}|[A-Za-z]{2,})/g, m => !/^(?:익명|비공개|없음|생략|삭제|미기재|[OoXx]+)$/.test(m[1]!)],
  ['나이', /(?<![\d.~-])(?<![~-]\s)\d{1,3}\s?(?:세(?![트대])|살)(?!\s?(?:이상|이하|미만|초과|~|-|부터|까지))/g],
  ['나이', /(?:스물|스무|서른|마흔|쉰|예순|일흔|여든|아흔)\s?(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉)?\s?살/g],
  ['나이', /^\s*(?:[-*•]\s*)?(?:환자\s?)?(?:나이|연령)\s*:\s*(?:만\s?)?\d{1,3}(?!\d|\s?대|\s?세|\s?살|\s?[~-])/g],
  ['나이', /(?<!\d)(?:\d{4}|\d{2})\s?년\s?생/g],
  ['나이', /(?<![A-Za-z가-힣])(?:M|F|남|여)\s?\/\s?\d{2}(?!\d)|(?<![\d/])\d{2}\s?\/\s?(?:M|F|남|여)(?![A-Za-z가-힣])/g],
  ['날짜', /(?<!\d)(?:19|20)\d{2}\s?[-./]\s?(?:1[0-2]|0?[1-9])(?:\s?[-./]\s?\d{1,2})?(?!\d)/g],
  ['날짜', /(?<!\d)\d{2}([-./])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])(?![\d]|\s?(?:회|세트))/g],
  ['날짜', /(?<!\d)(?:\d{4}|\d{2})\s?년\s?\d{1,2}\s?월(?:\s?\d{1,2}\s?일)?/g],
  ['날짜', /(?<!\d|년|년\s)\d{1,2}\s?월\s?\d{1,2}\s?일/g],
  ['병원', /([가-힣A-Za-z0-9]{0,30}(?:대학교|대)\s|[가-힣A-Za-z0-9]{0,30}?)(한의원|의료원|보건소|클리닉|정형외과|신경외과|재활의학과|통증의학과|병원|의원)(?![가-힣]*성\s)/g, m => { const r = m[1]!.trim().replace(GENERIC, ''); return r.length >= 2 && !/^[OoXx]+$/.test(r) }],
  ['병원', /^\s*(?:[-*•]\s*)?(?:병원|병원명)\s*:\s*([가-힣A-Za-z0-9]+)/g, m => { const r = m[1]!.replace(GENERIC, '').replace(/병원|의원$/, ''); return r.length >= 2 && !/^[OoXx]+$/.test(r) }],
  ['연락처·번호', /(?<!\d)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g],
  ['연락처·번호', /(?<!\d)\d{6}\s?-\s?[1-8][\d*]{6}/g],
  ['연락처·번호', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g],
  ['연락처·번호', /(?:차트|등록|환자|병록)\s?번호\s*[:#]?\s*\d{3,}/g],
]
const LINK = /https?:\/\/[\x21-\x7e]+|(?<![\d.])10\.\d{4,9}\/[\x21-\x7e]+/g

/** Findings in line order, then by position in the line. */
export function findPatientInfo(text: string): PatientInfoFinding[] {
  // NFKC joins decomposed Hangul and folds full-width digits. Used for detection only.
  const lines = text.normalize('NFKC').split(/\r\n|\r|\n/)
  return lines.flatMap((raw, index) => {
    const line = raw.replace(LINK, ' ')
    const hits = RULES.flatMap(([kind, pattern, accept]) =>
      [...line.matchAll(pattern)]
        .filter((match) => !accept || accept(match))
        .map((match) => ({ kind, match: match[0].trim(), at: match.index + match[0].search(/\S/) })),
    ).sort((a, b) => a.at - b.at)
    const unique = new Map<string, PatientInfoFinding>()
    for (const { kind, match } of hits) {
      const key = `${kind}\n${match}`
      if (!unique.has(key)) unique.set(key, { line: index + 1, kind, match })
    }
    return [...unique.values()]
  })
}
