import { readFileSync } from 'node:fs'
const src = readFileSync('./client.js', 'utf8')
let failed = 0
const check = (n, ok, e) => { console.log((ok?'PASS':'FAIL')+' '+n+(e===undefined?'':' — '+e)); if(!ok) failed++ }

check('the launcher is registered in conversation.input.right', src.includes("LAUNCH_SLOT = 'conversation.input.right'"))
check('the launcher id is plan-graph.launch', src.includes("LAUNCH_ID = 'plan-graph.launch'"))
check('the launcher never returns null', !/return function Launcher[\s\S]{0,2000}?return null/.test(src.slice(src.indexOf('function makeLauncher'))))
/* This assertion used to require `store.toggle('')` — that the button opened
 * the editor dialog. The user corrected that: the control is the SWITCH and
 * nothing else. The old check is replaced rather than deleted, so the change of
 * meaning is recorded where the old behaviour was tested. */
const launcherBody = src.slice(src.indexOf('function makeLauncher'), src.indexOf('the plugin'));
check('the launcher is a switch, not a door: it never opens the overlay', !/store\.toggle\(/.test(launcherBody));
check('the launcher does not advertise a popup it will not open', !/'aria-haspopup'/.test(launcherBody));
check('pressing the launcher moves the mode', /deps\.toggle\(armed, props && props\.sessionId\)/.test(launcherBody));
check('the switch runs the command a person would type', /commands\.execute\(id, line, \[\]\)/.test(src));
check('arming sends the bare command, disarming sends off', /armed \? '\/' \+ COMMAND_NAME \+ ' off' : '\/' \+ COMMAND_NAME/.test(src));
check('the switch cannot be double-fired while a flip is in flight', /if \(!id \|\| flipping\) return Promise\.resolve\(false\)/.test(src));
check('react-dom is imported defensively', /try \{\s*ReactDOM = require\('react-dom'\)/.test(src))
check('the portal falls back to in-place rendering', /target \? createPortal\(scrim, target\) : scrim/.test(src))
check('the dialog has a modal role', src.includes("'aria-modal': 'true'"))
check('the scrim closes only on itself', /event\.target === event\.currentTarget/.test(src))
check('the new plan path calls submit', /callRemote\('submit'/.test(src))
check('the blank draft is one node with no edges', /edges: \[\]/.test(src) && /id: 'start'/.test(src))

// the two new locale values must agree across the three files
const en = JSON.parse(readFileSync('./locale/en.json','utf8'))
const zh = JSON.parse(readFileSync('./locale/zh.json','utf8'))
const loc = readFileSync('./client.locale.js','utf8')
check('en has action.newPlan', en['action.newPlan'] !== undefined, en['action.newPlan'])
check('zh has action.newPlan', zh['action.newPlan'] !== undefined, zh['action.newPlan'])
check('en has action.openPlanner', en['action.openPlanner'] !== undefined, en['action.openPlanner'])
check('client.locale.js mirrors action.newPlan EN', loc.includes("'action.newPlan': '"+en['action.newPlan']+"'"))
check('client.locale.js mirrors action.newPlan ZH', loc.includes("'action.newPlan': '"+zh['action.newPlan']+"'"))
check('client.locale.js mirrors action.openPlanner EN', loc.includes("'action.openPlanner': '"+en['action.openPlanner']+"'"))
check('client.locale.js mirrors action.openPlanner ZH', loc.includes("'action.openPlanner': '"+zh['action.openPlanner']+"'"))
check('the launcher does not nest a style tag inside a button',
  !/h\(\s*'button'[\s\S]{0,600}?h\('style'/.test(src.slice(src.indexOf('function makeLauncher'))))
check('the launcher wrapper adds no box', src.includes("'.pgl-wrap{display:contents}'"))

// ---- armed state reads as a switch, not a decoration ----------------------
const launchSrc = src.slice(src.indexOf('function makeLauncher'))
check('an armed launcher turns green, border and text together',
  /\.pgl\.is-armed\{border-color:var\(--dsw-alias-state-success-primary\)/.test(launchSrc) &&
  launchSrc.includes('color:var(--dsw-alias-state-success-primary)'),
  'is-armed must set the success colour on the whole control')
check('the armed dot uses the same success colour as the pill',
  /\.pgl\.is-armed \.pgl__mark\{background:var\(--dsw-alias-state-success-primary\)\}/.test(launchSrc))
check('the unarmed state is not green',
  !/\.pgl\{[^}]*state-success-primary/.test(launchSrc))
check('the button exposes its on/off state to assistive tech',
  launchSrc.includes("'aria-pressed'"))
check('the label spells the state out in words',
  launchSrc.includes("t('mode.armed')") && launchSrc.includes("t('mode.unarmed')"))

// ---- the conversation view tab -------------------------------------------
check('a plan view tab is registered in conversation.view',
  src.includes("VIEW_SLOT = 'conversation.view'"))
check('the plan view id is its own, not a shipped one',
  src.includes("VIEW_ID = 'plan-graph'"))
check('the plan view sits between fleet and statistics',
  src.includes('VIEW_ORDER = 35'))
check('the inline editor is not a dialog',
  /inline\)[\s\S]{0,900}?'region'/.test(src) && /role: 'region'/.test(src))
check('the inline frame is a plain block, not a portalled scrim',
  src.includes("'pgx-embed'") && src.includes('if (inline) {'))
/* The tab drew no Close at all — a tab cannot be closed, so a button offering
 * to would be a lie. That is still true while there is nothing to lose; the
 * button appears only once leaving would cost unsaved work, and then it is the
 * question rather than a window control. Escape used to leave the tab and drop
 * the working copy without asking, which is what made the button necessary. */
check('the inline header draws no close button until leaving would cost work',
  src.includes('const closable = !inline || armed;') && /closable\s*\n?\s*\? h\(/.test(src))
check('the inline close is labelled as leaving, not closing',
  src.includes("t(inline ? 'action.discardAndLeave' : 'action.discardAndClose')"))
check('leaving the tab with unsaved work asks before it leaves',
  /if \(dirty && !closeArmed\) \{\s*\n\s*setCloseArmed\(true\);\s*\n\s*return;\s*\n\s*\}\s*\n\s*if \(inline\)/.test(src))

// ---- a plan that arrives while armed should show itself ------------------
check('the launcher watches the attached graph, not just the switch',
  launchSrc.includes('project.graphId') && launchSrc.includes('seenRef'))
check('a newly attached plan opens the editor',
  launchSrc.includes('deps.reveal') && /reveal:\s*function\s*\(graphId\)/.test(src))
check('the first graph after mount is only remembered, never popped',
  /seenRef\.current === null\)\s*\{\s*\n\s*seenRef\.current = attached;\s*\n\s*return;/.test(launchSrc))
check('revealing targets the graph the host named',
  /reveal:[\s\S]{0,220}?store\.open\(id\)/.test(src))
check('the reveal is only wired while the switch is on',
  /if \(!armed \|\| !attached\) return;/.test(launchSrc))
console.log(failed===0?'ALL CHECKS PASSED':'FAILED '+failed)
process.exit(failed===0?0:1)
