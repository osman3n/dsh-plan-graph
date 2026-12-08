/* The harness reporter, tested against recorded CDP events.
 *
 * This exists because of one failure that cost an hour: a route booted with
 * "no chunk registered as client.inspector.js", which names the plugin's
 * internal symptom and no request at all. The runner now keeps the page's
 * request log and reports the URL that failed — but a reporter that is only
 * exercised live is a reporter nobody has read. Every case below is a shape
 * Chrome really sends.
 */
import { requestProblems } from '../scripts/lib/browser.mjs'

let passed = 0
let failed = 0

function check(name, ok, detail) {
  if (ok) {
    passed += 1
    console.log('PASS  ' + name)
  } else {
    failed += 1
    console.log('FAIL  ' + name + (detail ? '\n      ' + detail : ''))
  }
}

function req(id, url) {
  return { method: 'Network.requestWillBeSent', params: { requestId: id, request: { url: url } } }
}

function done(id, status, url) {
  return {
    method: 'Network.responseReceived',
    params: { requestId: id, type: 'Script', response: { status: status, url: url } }
  }
}

function lost(id, errorText, type, canceled) {
  return {
    method: 'Network.loadingFailed',
    params: { requestId: id, type: type, errorText: errorText, canceled: Boolean(canceled) }
  }
}

/* 1. The case that started this: a chunk that never arrives. Chrome sends
 * `loadingFailed` with a requestId and no URL, so a reporter that prints the
 * event verbatim names nothing a person can look up. */
{
  const events = [
    req('1', 'http://127.0.0.1:8781/client.inspector.js'),
    lost('1', 'net::ERR_ABORTED', 'Script')
  ]
  const out = requestProblems(events)
  check('a chunk that never loaded is reported by URL, not by id', out.length === 1 && out[0].indexOf('client.inspector.js') >= 0, JSON.stringify(out))
  check('and it says which kind of file it was', out.length === 1 && out[0].indexOf('Script') >= 0, JSON.stringify(out))
  check('and it does not leak the opaque request id as the subject', out.length === 1 && out[0].indexOf(' for ') < 0, JSON.stringify(out))
}

/* 2. A 404 that a person can fix: the server answered, badly. */
{
  const out = requestProblems([req('2', 'http://127.0.0.1:8781/client.canvas.js'), done('2', 404, 'http://127.0.0.1:8781/client.canvas.js')])
  check('a 404 is reported with its status and URL', out.length === 1 && out[0].indexOf('404') >= 0 && out[0].indexOf('client.canvas.js') >= 0, JSON.stringify(out))
  check('a 200 is not a problem', requestProblems([req('3', 'http://127.0.0.1:8781/a.js'), done('3', 200, 'http://127.0.0.1:8781/a.js')]).length === 0)
}

/* 3. The favicon. The demo server has never served one and every route asks
 * for it; reporting it would bury a real 404 under one guaranteed line per
 * page. */
{
  const out = requestProblems([done('4', 404, 'http://127.0.0.1:8781/favicon.ico')])
  check('the favicon the demo never had is not reported', out.length === 0, JSON.stringify(out))
  check('but a favicon-shaped name that is not the favicon is reported', requestProblems([done('5', 404, 'http://127.0.0.1:8781/favicon.ico.js')]).length === 1)
}

/* 4. A navigation cancels whatever the previous page had in flight. That is
 * not a defect, and a suite that opens forty routes would report forty of
 * them if it were treated as one. */
{
  const out = requestProblems([
    req('6', 'http://127.0.0.1:8781/old.js'),
    lost('6', 'net::ERR_ABORTED', 'Script', true)
  ])
  check('a load cancelled by a navigation is not a failure', out.length === 0, JSON.stringify(out))
}

/* 5. Kinds that cannot break the page are ignored: an image that fails leaves
 * a drawing missing, not a component unregistered. */
{
  const out = requestProblems([lost('7', 'net::ERR_FAILED', 'Image')])
  check('a failed image is not treated as a broken page', out.length === 0, JSON.stringify(out))
  check('a failed stylesheet is', requestProblems([req('8', 'https://x/a.css'), lost('8', 'net::ERR_FAILED', 'Stylesheet')]).length === 1)
}

/* 6. Nothing at all. */
check('a clean load reports nothing', requestProblems([]).length === 0)

console.log('')
if (failed) {
  console.log(`${failed} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`${passed} passed`)
