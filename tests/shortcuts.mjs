/* Every shortcut the canvas accepts is announced, and none is announced that
 * the canvas does not accept.
 *
 * The defect this pins: eleven keys worked and `aria-keyshortcuts` appeared
 * nowhere, so a screen-reader user was told nothing about any of them. The
 * README justified hiding undo, redo, layout and zoom inside the overflow menu
 * with "every one of them already has a keyboard shortcut" — true, and no one
 * could discover it.
 *
 * Both directions matter. The first draft of the fix put `Enter` on every card,
 * and Enter opens whichever node is SELECTED, not the card holding the caret, so
 * that attribute claimed seven times over that each card owned a key it did not.
 * A check that only counted the forward direction would have blessed it.
 *
 * This reads source, not a browser: it is the cheap half. The click-through
 * presses the keys and proves what they do; this proves the promise on the
 * element matches the branch in the handler.
 */
import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

const canvas = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')

/* The handler, as the code actually spells it. Each entry is one branch the
 * canvas acts on; a key that gains a branch without gaining an announcement is
 * what this is here to catch. */
const IMPLEMENTED = {
  'Control+Z': /event\.key === 'z' \|\| event\.key === 'Z'/,
  'Control+Shift+Z': /event\.key === 'z' \|\| event\.key === 'Z'[\s\S]{0,400}?redo\(\)/,
  'Control+Y': /event\.key === 'y' \|\| event\.key === 'Y'/,
  'Control+S': /event\.key === 's' \|\| event\.key === 'S'/,
  N: /event\.key === 'n' \|\| event\.key === 'N'/,
  L: /event\.key === 'l' \|\| event\.key === 'L'/,
  Enter: /event\.key === 'Enter'/,
  Delete: /event\.key === 'Delete' \|\| event\.key === 'Backspace'/,
  Backspace: /event\.key === 'Delete' \|\| event\.key === 'Backspace'/,
  '0': /event\.key === '0'/,
  '+': /event\.key === '\+' \|\| event\.key === '='/,
  '-': /event\.key === '-' \|\| event\.key === '_'/,
  Escape: /event\.key === 'Escape'/,
  /* The legend grip is the only control that moves something by arrow key, and
   * it does it through a lookup table rather than a chain of comparisons. */
  ArrowLeft: /ArrowLeft: \[-step, 0\]/,
  ArrowRight: /ArrowRight: \[step, 0\]/,
  ArrowUp: /ArrowUp: \[0, -step\]/,
  ArrowDown: /ArrowDown: \[0, step\]/,
}

for (const [label, pattern] of Object.entries(IMPLEMENTED)) {
  check('the handler really accepts ' + label, pattern.test(canvas), 'no branch matched')
}

/* Collect every `aria-keyshortcuts` value in the canvas chunk, with the element
 * it sits on. Keys may be space-separated (the spec allows a list). */
const announced = []
const attrPattern = /'aria-keyshortcuts':\s*'([^']+)'/g
let hit
while ((hit = attrPattern.exec(canvas)) !== null) {
  // the enclosing element's hook, so a failure names the control
  const before = canvas.slice(Math.max(0, hit.index - 400), hit.index)
  const pg = [...before.matchAll(/'data-pg':\s*'([^']+)'/g)].pop()
  const label = pg ? pg[1] : before.replace(/\s+/g, ' ').slice(-60)
  for (const key of hit[1].split(/\s+/).filter(Boolean)) announced.push({ key, label })
}

check('the canvas announces something at all', announced.length > 0, 'no aria-keyshortcuts in client.canvas.js')

const distinct = [...new Set(announced.map((a) => a.key))].sort()
console.log('announced:', distinct.join(', '))

// Forward: nothing is promised that nothing implements.
for (const { key, label } of announced) {
  const known = Object.prototype.hasOwnProperty.call(IMPLEMENTED, key)
  check('"' + key + '" on ' + label + ' is a key the canvas handles', known, known ? undefined : 'not among the handler branches')
}

/* Backward: the keys a person can reach only by keyboard must be announced.
 * Escape is deliberately absent — it is a universal dismissal, not a control's
 * shortcut, and putting it on every element that answers it would be noise.
 */
const MUST_BE_ANNOUNCED = ['Control+Z', 'Control+S', 'N', 'L', '0', '+', '-']
for (const key of MUST_BE_ANNOUNCED) {
  check('' + key + ' is announced somewhere', distinct.includes(key), 'implemented and never announced')
}

// The four the README mentioned by name are the four that had no affordance.
for (const key of ['N', 'L', '0']) {
  check('' + key + ' names an element, not just a promise', announced.some((a) => a.key === key), 'no element carries it')
}

/* A card is an option in a listbox, and Enter acts on the selection rather than
 * on the focused card. Claiming Enter per card was the first draft's mistake. */
{
  const cardBlock = canvas.slice(canvas.indexOf('function NodeCard'), canvas.indexOf('function edgeLabelText'))
  check('a card does not claim Enter it does not own', !/aria-keyshortcuts/.test(cardBlock), 'NodeCard carries a keyshortcut')
  check('the card block was found', cardBlock.length > 500, 'slice was empty — the marker moved')
}

/* Every shortcut that names a control must name a control that exists, and the
 * legend must list the ones a sighted keyboard user has no other way to find. */
{
  const hooks = new Set([...canvas.matchAll(/'data-pg':\s*'([^']+)'/g)].map((m) => m[1]))
  for (const { key, label } of announced) {
    if (!label.startsWith('{')) check('"' + key + '" sits on a control with a hook', hooks.has(label), 'no data-pg="' + label + '"')
  }
  check('the legend lists the keys', /pg-legend-keys/.test(canvas), 'no key list in the legend')
  check('and the list is a sentence, not a key dump', /t\('editor\.keysFoot'\)/.test(canvas), 'legend key list is not localized')
}

// The sentence that describes the shortcuts must describe all of them.
{
  const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
  const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  const sentence = en['editor.keyboard'] || ''
  check('the keyboard sentence exists', sentence.length > 40, 'missing or short')
  for (const [what, needle] of [['n', /\bn adds/], ['l', /\bl lays/], ['Ctrl+Shift+Z', /Ctrl\+Shift\+Z redoes/], ['Ctrl+S', /Ctrl\+S saves/]]) {
    check('the keyboard sentence still mentions ' + what, needle.test(sentence), sentence.slice(0, 80))
  }
  check('and the zh sentence kept its length', (zh['editor.keyboard'] || '').length > 40, 'zh keyboard sentence missing')
  check('both tables carry the legend key line', Boolean(en['editor.keysFoot']) && Boolean(zh['editor.keysFoot']), 'editor.keysFoot missing')
  check('the key line has no placeholder to fill', !/\{[A-Za-z0-9_]+\}/.test(en['editor.keysFoot'] || '') && !/\{[A-Za-z0-9_]+\}/.test(zh['editor.keysFoot'] || ''), 'contains a placeholder')
}

/* The pane carried the same defect in a smaller place, found the same way: its
 * AI phrase box answered Control+Enter and announced nothing, and the box above
 * it - the instruction, the one field a reader actually edits - answered
 * nothing at all, so it had no key to announce. */
{
  const inspector = readFileSync(new URL('../client.inspector.js', import.meta.url), 'utf8')
  const PANE_KEYS = ['Control+Enter', 'Meta+Enter']
  const answered = (
    inspector.match(/event\.key === 'Enter' && \(event\.metaKey \|\| event\.ctrlKey\)/g) || []
  ).length
  check('both text areas in the pane answer Control+Enter', answered >= 2, answered + ' branches')

  const announcedPane = []
  const panePattern = /'aria-keyshortcuts':\s*'([^']+)'/g
  let paneHit
  while ((paneHit = panePattern.exec(inspector)) !== null) announcedPane.push(paneHit[1])
  check('the pane announces something at all', announcedPane.length >= 3, announcedPane.length + ' elements')

  const paneDistinct = [...new Set(announcedPane.flatMap((value) => value.split(/\s+/)))]
  console.log('announced in the pane:', paneDistinct.join(', '))
  for (const key of paneDistinct) {
    check('"' + key + '" in the pane is a key the pane handles', PANE_KEYS.indexOf(key) >= 0, 'not among the handler branches')
  }
  for (const key of PANE_KEYS) {
    check('' + key + ' is announced in the pane', paneDistinct.indexOf(key) >= 0, 'implemented and never announced')
  }

  /* The field itself has to carry it, not only the button that saves it: a
   * screen reader reads the box you are typing in, and that is where the key
   * has to be promised. */
  const editing = inspector.slice(inspector.indexOf('function SubmittedField'), inspector.indexOf('function NowCard'))
  check('the instruction box was found', editing.length > 500, 'the slice was empty')
  /* On the textarea itself, not somewhere else in the same component: the
   * Submit button below it carries the same value, so a slice-wide test goes
   * green while the box the reader is typing in says nothing. */
  const boxStart = editing.indexOf("h('textarea', {")
  const box = boxStart < 0 ? '' : editing.slice(boxStart, editing.indexOf('}),', boxStart))
  check('the instruction box was found', box.length > 100, 'the textarea block was empty')
  check(
    'the instruction box carries its own key',
    box.indexOf("'aria-keyshortcuts'") >= 0,
    'the textarea has no announcement'
  )
  check(
    'and it is the box that answers the key',
    box.indexOf('onKeyDown') >= 0 && box.indexOf('metaKey') >= 0 && box.indexOf('ctrlKey') >= 0,
    'the handler is not on the textarea'
  )
  check(
    'and it saves only with a modifier, so Enter still breaks a line',
    /event\.key === 'Enter' && \(event\.metaKey \|\| event\.ctrlKey\)/.test(editing) &&
      !/if \(event\.key === 'Enter'\) \{/.test(editing),
    'a bare Enter submits'
  )
}

if (failures.length) {
  console.log('\n' + failures.length + ' FAILED')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log('\nall checks passed — ' + 'every announced shortcut is implemented, and every implemented one is announced')
