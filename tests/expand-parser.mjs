/* One model call, two parsers: the shape a reply must have before it can touch a graph. */
import { buildExpandPrompt, parseExpandReply, buildFramingPrompt, parseFramingReply } from '../lib/expand.js'
import { validateGraph, LENGTHS } from '../lib/graph.js'

let failed = 0
const check = (n, ok, e) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (e === undefined ? '' : ' — ' + e)); if (!ok) failed++ }

const good = JSON.stringify({ title: 'Wire the store', instruction: 'Move the read path onto the new store.', acceptance: 'The old path is gone.' })
const node = parseExpandReply(good)
check('a plain JSON reply parses', node.ok === true, JSON.stringify(node))
check('the fields come back', node.node.title === 'Wire the store' && node.node.instruction.length > 0)
check('acceptance survives', node.node.acceptance === 'The old path is gone.')

const fenced = '```json\n' + good + '\n```'
check('a fenced reply parses', parseExpandReply(fenced).ok === true)

const chatty = 'Sure! Here you go:\n' + good + '\nLet me know if you want changes.'
check('a chatty reply parses', parseExpandReply(chatty).ok === true)

check('an empty reply is refused', parseExpandReply('').ok === false)
check('prose with no object is refused', parseExpandReply('I think you should just write it.').reason === 'unparsable')
check('broken JSON is refused', parseExpandReply('{ "title": ').reason === 'unparsable')
check('an array is refused', parseExpandReply('[1,2,3]').reason === 'unparsable')

const noInstruction = parseExpandReply(JSON.stringify({ title: 'Only a title' }))
check('a reply missing the instruction is refused', noInstruction.ok === false && noInstruction.reason === 'empty')

const longTitle = parseExpandReply(JSON.stringify({ title: 't'.repeat(200), instruction: 'Do it.' }))
check('an over-long title is trimmed to the limit', longTitle.ok && longTitle.node.title.length === LENGTHS.graphTitle[1], longTitle.ok ? String(longTitle.node.title.length) : 'no')
const longInstruction = parseExpandReply(JSON.stringify({ title: 'T', instruction: 'x'.repeat(3000) }))
check('an over-long instruction is trimmed', longInstruction.ok && longInstruction.node.instruction.length === LENGTHS.instruction[1])
const longAcceptance = parseExpandReply(JSON.stringify({ title: 'T', instruction: 'Do it.', acceptance: 'y'.repeat(900) }))
check('an over-long acceptance is trimmed', longAcceptance.ok && longAcceptance.node.acceptance.length === LENGTHS.acceptance[1])

const multiline = parseExpandReply(JSON.stringify({ title: 'A\n  title', instruction: 'Do\nit.', acceptance: null }))
check('a title is flattened to one line', multiline.ok && !multiline.node.title.includes('\n'))
check('a null acceptance becomes null', multiline.node.acceptance === null)

const emptyAcceptance = parseExpandReply(JSON.stringify({ title: 'T', instruction: 'Do it.', acceptance: '   ' }))
check('a blank acceptance becomes null', emptyAcceptance.ok && emptyAcceptance.node.acceptance === null)

/* The important one: whatever comes out must be a legal node. */
const legal = validateGraph({ title: 'Shape check', nodes: [{ id: 'start', kind: 'task', title: longTitle.node.title, instruction: longInstruction.node.instruction, acceptance: longAcceptance.node.acceptance, position: { x: 0, y: 0 } }], edges: [] }, {})
check('expanded fields pass graph validation', legal.problems.length === 0, JSON.stringify(legal.problems))

const prompt = buildExpandPrompt({ phrase: 'wire the store', kind: 'check', title: 'Store' })
check('the prompt carries the rough note', prompt.user.includes('wire the store'))
check('the prompt states the step kind', prompt.user.includes('Step kind: check'))
check('a check step is told to end in a verdict', prompt.user.includes('verdict'))
check('the prompt names the current title when there is one', prompt.user.includes('"Store"'))
check('an empty phrase still asks for something sensible', buildExpandPrompt({}).user.includes('nothing yet'))

const framing = parseFramingReply(JSON.stringify({ start: 'A failing test', expectedResult: 'The suite is green' }))
check('a framing reply parses', framing.ok === true && framing.framing.start === 'A failing test')
check('a framing reply keeps the expected result', framing.framing.expectedResult === 'The suite is green')
check('a framing reply missing a half is refused', parseFramingReply(JSON.stringify({ start: 'x' })).ok === false)
check('the framing prompt names the goal', buildFramingPrompt({ goal: 'ship the plugin' }).user.includes('ship the plugin'))

console.log(failed === 0 ? 'ALL CHECKS PASSED' : 'FAILED ' + failed)
process.exit(failed === 0 ? 0 : 1)
