// Runs under `osascript -l JavaScript`, not Node. Prints one JSON object to stdout.
//   text <absolute path>              -> {"ok":true,"pages":[{"text":"...","box":{...},"lines":[...]},null]}
//   ocr <absolute path> <pageIndex>   -> {"ok":true,"text":"..."}
//   failure                           -> {"ok":false,"reason":"..."}
ObjC.import('PDFKit')
ObjC.import('AppKit')
ObjC.import('Vision')

function fail(reason) {
  return { ok: false, reason: reason }
}

function rectangle(rect) {
  return { x: rect.origin.x, y: rect.origin.y, width: rect.size.width, height: rect.size.height }
}

function isFiniteRectangle(rect) {
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
}

// Line selections with their boxes, in PDFKit's order. An empty list keeps the page text as it is.
function readLines(page) {
  const whole = page.selectionForRange($.NSMakeRange(0, Number(page.numberOfCharacters)))
  if (whole.isNil()) return []
  const lines = ObjC.unwrap(whole.selectionsByLine).map(function (selection) {
    const line = rectangle(selection.boundsForPage(page))
    const text = ObjC.unwrap(selection.string)
    line.text = typeof text === 'string' ? text : ''
    return line
  })
  return lines.every(isFiniteRectangle) ? lines : []
}

function readPages(doc, count) {
  const pages = []
  for (let i = 0; i < count; i++) {
    const page = doc.pageAtIndex(i)
    const text = ObjC.unwrap(page.string)
    if (typeof text !== 'string') {
      pages.push(null)
      continue
    }
    const box = rectangle(page.boundsForBox(0))
    const usable = isFiniteRectangle(box)
    pages.push({
      text: text,
      box: usable ? box : { x: 0, y: 0, width: 0, height: 0 },
      lines: usable ? readLines(page) : [],
    })
  }
  return { ok: true, pages: pages }
}

function recognize(doc, index) {
  const page = doc.pageAtIndex(index)
  const box = page.boundsForBox(0)
  const scale = 200 / 72 // about 200 dpi
  const sideways = Math.abs(Number(page.rotation)) % 180 === 90
  const width = (sideways ? box.size.height : box.size.width) * scale
  const height = (sideways ? box.size.width : box.size.height) * scale
  const image = page.thumbnailOfSizeForBox($.NSMakeSize(width, height), 0)
  const bitmap = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation)
  const png = bitmap.representationUsingTypeProperties(4, $({}))

  const request = $.VNRecognizeTextRequest.alloc.init
  request.recognitionLevel = 0 // accurate
  request.recognitionLanguages = $(['ko-KR', 'en-US'])
  const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(png, $({}))
  const error = Ref()
  // A failed request must stay a failure; returning '' would store a broken OCR as a blank page.
  if (!handler.performRequestsError($([request]), error)) {
    let detail = ''
    try {
      detail = ObjC.unwrap(error[0].localizedDescription) || ''
    } catch (e) {
      detail = ''
    }
    return fail('OCR에 실패했습니다' + (detail ? ': ' + detail : ''))
  }
  const lines = ObjC.unwrap(request.results).map(function (observation) {
    return ObjC.unwrap(observation.topCandidates(1).objectAtIndex(0).string)
  })
  return { ok: true, text: lines.join('\n') }
}

function handle(argv) {
  const mode = argv[0]
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[1]))
  if (doc.isNil()) return fail('PDF를 열 수 없습니다. 파일이 없거나 깨졌을 수 있습니다')
  if (doc.isLocked) return fail('암호로 잠긴 PDF입니다. 암호를 푼 파일을 등록하세요')
  const count = Number(doc.pageCount) // arrives as a string
  if (!(count > 0)) return fail('PDF에 페이지가 없습니다')
  if (mode === 'text') return readPages(doc, count)
  if (mode === 'ocr') return recognize(doc, Number(argv[2]))
  return fail('알 수 없는 작업입니다: ' + mode)
}

function run(argv) {
  try {
    return JSON.stringify(handle(argv))
  } catch (error) {
    return JSON.stringify(fail('PDF를 처리하지 못했습니다: ' + error.message))
  }
}
