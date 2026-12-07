/* One model call, two parsers: the shape a reply must have before it can touch a graph. */
import { buildExpandPrompt, parseExpandReply, buildFramingPrompt, parseFramingReply } from '../lib/expand.js'
import { validateGraph, LENGTHS } from '../lib/graph.js'

let failed = 0
const check = (n, ok, e) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (e === undefined ? '' : ' — ' + e)); if (!ok) failed++ }

const good = JSON.stringify({ instruction: 'Move the read path onto the new store.' })
const node = parseExpandReply(good)
check('a plain JSON reply parses', node.ok === true, JSON.stringify(node))
check('the instruction comes back', node.node.instruction.length > 0)
/* The step already has a name and a kind the person chose. A model that also
 * answers with them must not be able to overwrite either. */
check('no title is returned', node.node.title === undefined, JSON.stringify(node.node))
check('no acceptance is returned', node.node.acceptance === undefined, JSON.stringify(node.node))
const ignorable = parseExpandReply(JSON.stringify({ title: 'Wire the store', instruction: 'Do it.', acceptance: 'Done.' }))
check(
  'a reply that also proposes a title and acceptance is narrowed to the instruction',
  ignorable.ok === true && ignorable.node.title === undefined && ignorable.node.acceptance === undefined,
  JSON.stringify(ignorable.node)
)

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

const longInstruction = parseExpandReply(JSON.stringify({ instruction: 'x'.repeat(3000) }))
check('an over-long instruction is trimmed', longInstruction.ok && longInstruction.node.instruction.length === LENGTHS.instruction[1])

const multiline = parseExpandReply(JSON.stringify({ instruction: 'Do\nit.' }))
check('a multiline instruction keeps its newline', multiline.ok && multiline.node.instruction.includes('\n'))

/* The important one: what comes out must be a legal node once the person's own
 * title and kind are put back beside it. */
const legal = validateGraph(
  {
    title: 'Shape check',
    nodes: [
      { id: 'start', kind: 'task', title: 'Shape check', instruction: longInstruction.node.instruction, position: { x: 0, y: 0 } },
    ],
    edges: [],
  },
  {}
)
check('the expanded instruction passes graph validation', legal.problems.length === 0, JSON.stringify(legal.problems))

const prompt = buildExpandPrompt({ phrase: 'wire the store', kind: 'check', title: 'Store' })
check('the schema asks for the instruction alone', prompt.system.includes('"instruction"') && !prompt.system.includes('"acceptance"'), prompt.system)
check('the model is told the name and kind are not its to change', /not yours to change/i.test(prompt.system), prompt.system)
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
