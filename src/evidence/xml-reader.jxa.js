// Runs under `osascript -l JavaScript`, not Node. Prints one JSON object to stdout.
//   <absolute path> -> {"ok":true,"xml":"..."} (canonical XML: no DOCTYPE, CDATA or comments)
//   failure         -> {"ok":false,"reason":"..."}
ObjC.import('Foundation')

const UNREADABLE = 'XML을 읽을 수 없습니다. 파일이 깨졌거나 XML이 아닙니다'
const LOAD_EXTERNAL_ENTITIES_NEVER = 1 << 19
const PRESERVE_WHITESPACE = 1 << 25 // without it, text made only of spaces between elements is dropped

function run(argv) {
  try {
    const url = $.NSURL.fileURLWithPath(argv[0])
    // The error argument must stay null: reading the returned error object crashes osascript.
    const doc = $.NSXMLDocument.alloc.initWithContentsOfURLOptionsError(url, LOAD_EXTERNAL_ENTITIES_NEVER | PRESERVE_WHITESPACE, null)
    if (doc.isNil()) return JSON.stringify({ ok: false, reason: UNREADABLE })
    return JSON.stringify({ ok: true, xml: ObjC.unwrap(doc.canonicalXMLStringPreservingComments(false)) })
  } catch (error) {
    return JSON.stringify({ ok: false, reason: UNREADABLE + ': ' + error.message })
  }
}
