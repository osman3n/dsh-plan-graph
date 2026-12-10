/* The top bar states each fact once, and the exceptions are the ones that
 * speak.
 *
 * Measured before this test existed, at 1280x800 on
 * `?view=canvas&graph=release-gate-review&layout=raw`: `.pg-bar-lead` was 292px
 * carrying the title and TWO bordered chips — `Enforce` (54px, the default
 * mode, never changing) and the run status — and `.pg-bar-meta` was 86px
 * reading `Revision 7 · Saved`. So the loudest things on the line were facts
 * that are true on every screen: the default mode in force, and a plan that is
 * saved because nothing has been touched.
 *
 * The bar now says the mode once, quietly, in the provenance line; it says
 * `Unsaved changes` when there is something to save and nothing when there is
 * not; and the run status is the only badge left. This file holds that shape.
 */
import { readFileSync } from 'node:fs'

globalThis.document = {
  activeElement: null, body: { appendChild() {}, removeChild() {}, style: {} },
  head: { appendChild() {} }, documentElement: {},
  contains: () => true, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  querySelector: () => null, addEventListener() {}, removeEventListener() {},
}
globalThis.window = Object.assign(globalThis, {
  setTimeout: (fn) => { fn(); return 0 }, clearTimeout() {}, requestAnimationFrame: (fn) => { fn(); return 0 },
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, getComputedStyle: () => ({ getPropertyValue: () => '' }),
})

const CHUNKS = {}
globalThis.window.__ModuleLoader__ = { load(reg) { CHUNKS[reg.chunk || reg.id] = reg } }
globalThis.React = require_react()
function require_react() {
  const h = (type, props, ...kids) => ({ type, props: props || {}, children: kids.flat() })
  const state = []
  globalThis.__HOOKS__ = state
  return {
    createElement: h, Fragment: 'fragment',
    useState(init) { const i = hookCursor++; if (!(i in state)) state[i] = typeof init === 'function' ? init() : init; return [state[i], (v) => { state[i] = typeof v === 'function' ? v(state[i]) : v }] },
    useEffect() { hookCursor++ }, useMemo(fn) { hookCursor++; return fn() },
    useCallback(fn) { hookCursor++; return fn }, useRef(v) { hookCursor++; return { current: v } },
    useLayoutEffect() { hookCursor++ },
  }
}
const React = globalThis.React
let hookCursor = 0
function renderNode(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(renderNode).join('')
  if (typeof node.type === 'function') return renderNode(node.type({ ...node.props, children: node.children }))
  const attrs = Object.entries(node.props || {}).filter(([k]) => !k.startsWith('on') && k !== 'style' && k !== 'dangerouslySetInnerHTML')
    .map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('')
  return `<${node.type}${attrs}>${(node.children || []).map(renderNode).join('')}</${node.type}>`
}
/* Each build registers under the same chunk id, so the loader is reset per
 * build: a mutation must be read by its own render, not shared with the last. */
function build(source) {
  for (const key of Object.keys(CHUNKS)) delete CHUNKS[key]
  new Function('window', 'document', 'React', source.replace('window.__ModuleLoader__.load', '__ModuleLoader__.load'))(globalThis.window, globalThis.document, React)
  return CHUNKS['client.canvas.js'].factory(() => React)
}

const URL_CANVAS = new URL('../client.canvas.js', import.meta.url)
const src = readFileSync(URL_CANVAS, 'utf8')
const mod = build(src)

let pass = 0, fail = 0
const ck = (l, ok, d) => { if (ok) { pass++; console.log('  ok  ' + l) } else { fail++; console.log('  FAIL ' + l + (d ? ' :: ' + d : '')) } }
const t = (k) => k

const mk = (status, extra = {}) => ({
  id: 'demo', title: 'Demo', revision: 7,
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'do a', acceptance: null, tools: null, position: { x: 80, y: 80 }, note: null },
    { id: 'b', kind: 'check', title: 'B', instruction: 'check b', acceptance: 'ok', tools: null, position: { x: 400, y: 80 }, note: null },
  ],
  edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }],
  meta: { start: 'green', expectedResult: 'done' },
  run: { status, cursor: null, seq: 0, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] },
  ...extra,
})

const props = (graph, mode) => ({
  graph, t, reloadToken: 0, mode,
  onSave: async () => {}, onApprove: async () => {}, onReject: async () => {}, onRefresh() {}, onClose() {},
})

/* One slice of the rendered tree, so an assertion about the provenance line
 * cannot be satisfied by the same words somewhere else in the bar. */
const between = (html, from, to) => {
  const a = html.indexOf(from)
  if (a < 0) return ''
  const b = html.indexOf(to, a + from.length)
  return html.slice(a, b < 0 ? undefined : b)
}
const strip = (html) => html.replace(/<[^>]*>/g, '')

function render(mode, status) {
  hookCursor = 0
  globalThis.__HOOKS__.length = 0
  return renderNode(React.createElement(mod.Canvas, props(mk(status), mode)))
}

/* --- the lead: one title, and the run status as the only badge ------------- */

const running = render('enforce', 'running')
const lead = between(running, 'className="pg-bar-lead"', 'className="pg-bar-meta"')
ck('the bar still opens with the plan title', /className="pg-bar-title"/.test(lead))
ck('the default mode gets no badge beside the title', lead.indexOf('pg-chip--brand') < 0, strip(lead))
ck('the run status is still the one badge on the bar', /pg-chip--running/.test(lead) && lead.indexOf('runStatus.running') > 0, strip(lead))

const review = render('enforce', 'review')
const reviewLead = between(review, 'className="pg-bar-lead"', 'className="pg-bar-meta"')
ck('in review the lead carries no badge at all', reviewLead.indexOf('pg-chip') < 0, strip(reviewLead))

/* --- the provenance line: the mode, the revision, and only the exception --- */

const meta = between(running, 'className="pg-bar-meta"', 'className="pg-bar-gap"')
ck('the mode is stated in the provenance line', meta.indexOf('mode.enforce') > 0, strip(meta))
ck('the revision is stated there too', meta.indexOf('editor.revision') > 0, strip(meta))
ck('the bar does not say a clean plan is saved',
  !/saved/i.test(strip(meta)) && !/t\('editor\.saved'\)/.test(src), strip(meta))
ck('advisory is stated and tinted, because a gate that only warns must not be skimmed',
  (() => { const html = render('advisory', 'running'); const m = between(html, 'className="pg-bar-meta"', 'className="pg-bar-gap"'); return m.indexOf('mode.advisory') > 0 && m.indexOf('pg-bar-mode--advisory') > 0 })(),
  strip(meta))
ck('enforcing carries no tint', meta.indexOf('pg-bar-mode--advisory') < 0, strip(meta))

/* One word cannot promise two different things about what a gate does, and the
 * bar has no room to say it twice. The sentence rides on the chip as its
 * tooltip, per mode, so the word stays one word. */
ck('the mode chip carries the sentence that says what it promises',
  /title: t\(props\.mode === 'advisory' \? 'mode\.advisoryHint' : 'mode\.enforceHint'\)/.test(src) &&
    render('advisory', 'running').indexOf('mode.advisoryHint') > 0 &&
    render('enforce', 'running').indexOf('mode.enforceHint') > 0,
  (src.match(/title: t\(props\.mode[^\n]*/) || ['missing'])[0])

/* A state colour used as text is the trap this file exists to avoid: measured
 * on the bar, the warn token raw is 2.15:1 on white, which is not readable. It
 * is mixed toward the primary label the way --pg-text-dim and the Start/Finish
 * badges already are. This pins the declaration, because a later "simplify this
 * to var(--dsw-alias-state-warn-primary)" would look like a tidy-up and would
 * quietly make the word unreadable. */
ck('the advisory tint is a mix, not the raw fill token',
  /\.pg-bar-mode--advisory\{color:color-mix\(in srgb,var\(--dsw-alias-state-warn-primary\) 60%,var\(--dsw-alias-label-primary\)\)\}/.test(src),
  (src.match(/\.pg-bar-mode--advisory\{[^\n]*/) || ['missing'])[0])

/* The clamp has to fit the longest line this bar can print, or the ellipsis
 * eats the word that matters. `Enforce · Revision 7 · Unsaved changes` is the
 * widest it gets, and 34ch cut it. */
ck('the provenance line is allowed the width of its longest sentence', /max-width:44ch/.test(src))

/* Each fact is its own span and the dots between them are painted in CSS, so a
 * narrow bar can drop the revision without leaving an orphaned separator. */
ck('the dots between the facts are painted, not typed',
  /\.pg-bar-meta>span\+span::before\{content:" \u00b7 "\}/.test(src),
  (src.match(/\.pg-bar-meta>span[^\n]*/) || ['missing'])[0])
ck('a narrow bar drops the revision instead of holding a second row',
  /\.pg-bar-rev\{display:none\}/.test(src))
/* A fixed breakpoint cannot know how wide a status chip it is not drawing will
 * be: the running chip wrapped the row at 400 and 420 while the review chip fit
 * at 390. The bar therefore never wraps, and below 560 the title is the thing
 * that gives ground, shrinking to whatever is left. */
ck('the bar never wraps at all', /\.pg-bar\{[^}]*flex-wrap:nowrap/.test(src),
  (src.match(/\.pg-bar\{[^\n]*/) || ['missing'])[0])
ck('and the title is what gives ground on a narrow bar',
  /\.pg-bar-title\{max-width:none;flex:0 1 auto;min-width:0\}/.test(src))

/* --- the resting state is quiet, the changed one is not -------------------- */

ck('an edited plan says so', /dirty \? h\('span', \{ className: 'pg-bar-dirty' \}, t\('editor\.dirty'\)\)/.test(src), (src.match(/editor\.dirty[^\n]*/) || [''])[0])
ck('the saved string is gone from every table, not only from the render',
  !readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8').includes('editor.saved')
  && !readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8').includes('editor.saved')
  && !readFileSync(new URL('../client.locale.js', import.meta.url), 'utf8').includes('editor.saved'))

/* --- the last control in the bar is not a bare glyph ---------------------- */

ck('Refresh is spelled out instead of drawn', /\t *t\('action\.refresh'\)|: t\('action\.refresh'\)/.test(src) && src.indexOf(": '\\u21bb'") < 0, (src.match(/action\.refresh[^\n]*/g) || []).join(' | '))
ck('and the rendered button carries that word', running.indexOf('action.refresh') > 0 && running.indexOf('\u21bb') < 0)

/* --- NEGATIVE CONTROL ------------------------------------------------------
 * Take the mode back out of the provenance line and confirm the assertion that
 * reads it there goes red. Without this, a build that dropped the mode
 * entirely would still pass every "is it absent" assertion above.
 */
const withoutMode = src.replace(
  /\n *props\.mode\n *\? h\([\s\S]*?\)\n *: null,/,
  '\n            null,'
)
ck('the control mutation found the mode in the provenance line', withoutMode !== src)
if (withoutMode !== src) {
  const mutated = build(withoutMode)
  hookCursor = 0
  globalThis.__HOOKS__.length = 0
  const gone = renderNode(React.createElement(mutated.Canvas, props(mk('running'), 'enforce')))
  const goneMeta = between(gone, 'className="pg-bar-meta"', 'className="pg-bar-gap"')
  ck('and with it removed, the mode assertion above would fail', goneMeta.indexOf('mode.enforce') < 0, strip(goneMeta))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
