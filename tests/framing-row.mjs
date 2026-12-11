/**
 * The framing row is the only place a plan states where it starts and what it
 * must produce. It has to be reachable with nothing selected, it has to commit
 * on blur rather than per keystroke, and an emptied field must vanish from
 * `meta` rather than be stored as "".
 */

import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('  ok   ' + name)
  else { failures.push(name); console.log('  FAIL ' + name + (detail === undefined ? '' : ' — ' + detail)) }
}

const canvas = readFileSync('client.canvas.js', 'utf8')
const locale = JSON.parse(readFileSync('locale/en.json', 'utf8'))
const zh = JSON.parse(readFileSync('locale/zh.json', 'utf8'))
const dict = readFileSync('client.locale.js', 'utf8')

/* The row exists, sits between the style tag and the toolbar, and is a sibling
 * of the header rather than a child of it. */
const styleAt = canvas.indexOf("h('style', { dangerouslySetInnerHTML: { __html: CSS } })")
const frameAt = canvas.indexOf("className: 'pg-frame'")
const headerAt = canvas.indexOf("'header',\n          { className: 'pg-bar' }")
check('the framing row is rendered', frameAt > 0)
check('the framing row follows the stylesheet', frameAt > styleAt)
check('the framing row precedes the toolbar', frameAt < headerAt)
/* The framing row must close at the same indentation it opened, and the header
 * must open at the same indentation the row did. That is what makes them
 * siblings of each other and children of the root, rather than the toolbar
 * being swallowed by whichever element was written last. */
const rowOpen = canvas.lastIndexOf('? h(\n            \'div\',\n            { className: \'pg-frame\' }')
const rowClose = canvas.indexOf('\n          : null,\n        h(\n          \'header\',')
check('the framing row closes at its own indentation', rowClose > rowOpen && rowOpen > 0)
check('the toolbar opens as a sibling of the framing row', rowClose > 0)
/* And the row is not a fixture of the canvas any more: it renders only while
 * the goal is being edited, and the overflow menu is the way back to it. A
 * plan that already states its start and expected result used to spend 39px
 * at the top of every screen saying so again. */
check('the row renders only while the goal is being edited', canvas.includes('framingOpen\n          ? h('))
check('the menu is the way back to it at rest', canvas.includes("'data-pg': 'goal-edit'"))
check('the closed row is not on the canvas at rest',
  canvas.includes("        framingOpen\n          ? h(\n            'div',\n            { className: 'pg-frame' },"))

/* Both fields are labelled, bounded and committed by blur. */
check('the start field is labelled from the dictionary', canvas.includes("t('editor.startField')"))
check('the expected-result field is labelled from the dictionary', canvas.includes("t('editor.expectedResult')"))
check('the start field has a placeholder', canvas.includes("t('editor.startHint')"))
check('the expected-result field has a placeholder', canvas.includes("t('editor.expectedResultHint')"))
check('both fields cap at the validation ceiling', (canvas.match(/maxLength: 400/g) || []).length >= 2)
check('the fields commit on blur', (canvas.match(/commitFraming\(\{\}\);/g) || []).length === 2)
check('blur releases the focus claim before committing',
  (canvas.match(/framingFocusRef\.current = Math\.max\(0, framingFocusRef\.current - 1\);/g) || []).length === 2)
check('a commit with no change does not dirty the plan', canvas.includes('if (next.start === framingStart && next.expectedResult === framingExpected) return'))
check('the draft follows the document while the caret is elsewhere',
  canvas.includes('if (framingFocusRef.current > 0) return'))
check('Enter commits instead of saving the graph', (canvas.match(/if \(event\.key === 'Enter'\) event\.currentTarget\.blur\(\)/g) || []).length === 2)
check('typing does not commit per keystroke', canvas.includes('setFraming(Object.assign({}, framing, { start: event.target.value }))'))

/* The draft calls the host, reports failure, and cannot set state after unmount. */
check('the draft button is offered only when the host can answer', canvas.includes("props.onFrame\n              ? h(\n                  'button'"))
check('the draft button is disabled while working', canvas.includes('disabled: framingBusy'))
check('the draft sends the half-written framing as a goal', canvas.includes("goal: [framing.start, framing.expectedResult].filter(Boolean).join('\\n')"))
check('a failed draft names the refusal',
  /setFramingNote\(\{ kind: 'error', message: t\('error\.PLAN_GRAPH_NO_MODEL'\) \}\)/.test(canvas))
check('and a refusal is painted as a refusal, not as the same grey as a success',
  canvas.includes("framingNote.kind === 'ok' ? 'pg-frame-note--ok' : 'pg-frame-note--error'"))
check('a success is painted as one', canvas.includes("kind: 'ok', message: t('editor.phraseApplied')"))
check('a late reply cannot set state on a gone pane', canvas.includes('framingAliveRef.current = false') && canvas.includes('if (!framingAliveRef.current) return'))
check('a host reload replaces the draft, not just the graph', canvas.includes('setFraming(framingOf(next));'))

/* An emptied field must be deleted, which is the behaviour the inspector's
 * updateMeta already had and the row now shares. */
check('an emptied framing field is deleted from meta', canvas.includes("if (value === null || value === undefined || value === '') delete meta[key]"))

/* The pure reader tolerates a graph with no meta at all. */
const framingOfSrc = canvas.slice(canvas.indexOf('function framingOf(graph)'), canvas.indexOf('function Canvas(props)'))
const framingOf = new Function(framingOfSrc + '; return framingOf;')()
check('a graph without meta reads as two empty fields',
  JSON.stringify(framingOf({ nodes: [] })) === JSON.stringify({ start: '', expectedResult: '' }))
check('a graph with framing reads both',
  framingOf({ meta: { start: 'a', expectedResult: 'b' } }).expectedResult === 'b')
check('a non-object meta does not throw', framingOf({ meta: null }).start === '')

/* Every new string exists in both languages and in the chunk's mirror. */
for (const key of ['editor.startHint', 'editor.expectedResultHint']) {
  check('en has ' + key, typeof locale[key] === 'string' && locale[key].length > 0)
  check('zh has ' + key, typeof zh[key] === 'string' && zh[key].length > 0)
  check('the chunk mirrors ' + key, dict.includes("'" + key + "'"))
  check('the mirror matches en for ' + key, dict.includes("'" + key + "': '" + locale[key] + "'"))
  check('the mirror matches zh for ' + key, dict.includes("'" + key + "': '" + zh[key] + "'"))
}

/* No hardcoded colour crept into the new CSS. */
const frameCss = canvas.slice(canvas.indexOf('.pg-frame{'), canvas.indexOf("'.pg-chip{display:inline-flex"))
check('the framing CSS carries no hex colour', !/#[0-9a-fA-F]{3,8}\b/.test(frameCss), frameCss.match(/#[0-9a-fA-F]{3,8}\b/g)?.join(','))

if (failures.length) {
  console.log('\nFAILED ' + failures.length + ' of ' + (failures.length + 24 + 10))
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
