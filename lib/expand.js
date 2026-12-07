// Turning a rough phrase into a node worth running.
//
// A step carries a title, a kind, an instruction and an acceptance line, and the
// hard part was never filling them in, it was that a person types "wire the
// store" and the model that later runs the node needs something it can actually
// act on. This module is the prompt and the parser for one small model call that
// writes the instruction — and only the instruction: the name and the kind are
// the person's, so a reply that renames a step is discarded rather than obeyed.
//
// Two rules shape the whole file:
//
//   * The model proposes, the person disposes. Nothing here writes a graph;
//     the caller hands the result to the editor, which puts it in an undo step
//     the user can throw away.
//   * A bad reply is not a crash. Every failure path returns a reason the panel
//     can turn into a §17 refusal, because a half-parsed node saved into a
//     plan is worse than a button that said no.

import { LENGTHS } from './graph.js'

/** What the model is asked to produce, and the shape we will accept. */
const SCHEMA_HINT = [
  '{',
  '  "instruction": "what the agent must do, in the imperative, 2-6 sentences"',
  '}',
].join('\n')

const SYSTEM = [
  'You turn a rough note into one step of an agent work plan.',
  '',
  'Answer with JSON only, no prose, no code fence, in exactly this shape:',
  SCHEMA_HINT,
  '',
  'Rules:',
  '- "instruction" is at most 2000 characters. It says what to do, in what',
  '  order, and what to leave alone. Name files or commands only when the',
  '  rough note or the step kind makes them certain; never invent paths.',
  '- If the rough note is a question, the instruction is to answer it.',
  '- Do not add fields. Do not explain yourself.',
  '',
  'You are rewriting the instruction of a step that already has a name and a',
  'kind. Those are not yours to change, so do not propose them.',
].join('\n')

/**
 * The user turn. The step kind matters — a check has to end in something
 * pass/fail and a decide has to end in a branch — so it is stated rather than
 * left for the model to infer from the wording.
 */
const KIND_HINTS = Object.freeze({
  task: 'This step does work. The instruction should name the work and the order.',
  check:
    'This step is a check. The instruction should say what to run or inspect, and what verdict counts as passing.',
  decide: 'This step is a decision. The instruction should say which evidence decides it.',
  delegate:
    'This step hands work to a helper. The instruction says what to hand over and what must come back.',
  human:
    'This step waits for a person. The instruction says exactly what the person must do or approve before the run continues.',
})

export function buildExpandPrompt(input = {}) {
  const phrase = typeof input.phrase === 'string' ? input.phrase.trim() : ''
  const kind = typeof KIND_HINTS[input.kind] === 'string' ? input.kind : 'task'
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  const lines = []
  if (title.length > 0) lines.push(`The step is currently called "${title}".`)
  lines.push(`Step kind: ${kind}. ${KIND_HINTS[kind]}`)
  lines.push('')
  lines.push('Rough note from the user:')
  lines.push(phrase.length === 0 ? '(nothing yet — propose a sensible first step of this kind)' : phrase)
  return { system: SYSTEM, user: lines.join('\n'), kind, phrase }
}

/** Strip a fence the model added anyway, then take the outermost object. */
function extractObject(text) {
  const raw = String(text).replace(/\r\n/g, '\n').trim()
  if (raw.length === 0) return undefined
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced === null ? raw : fenced[1].trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return undefined
  try {
    const parsed = JSON.parse(body.slice(start, end + 1))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const oneLine = (value) => String(value).replace(/\s+/g, ' ').trim()

/**
 * Validate the reply against the same limit the graph enforces, so a value that
 * arrives here can never be the reason a later save is refused. Out-of-range
 * text is trimmed to the limit rather than rejected: the model overshooting by
 * a sentence should cost a sentence, not the whole expansion.
 *
 * Only the instruction is read. The step already has a name and a kind that the
 * person chose, and overwriting them from a model reply is exactly the kind of
 * surprise this button must not produce — a step whose name changed underneath
 * the reader is worse than one that stayed as it was.
 */
export function parseExpandReply(text, options = {}) {
  const instructionRange = options.instructionRange ?? LENGTHS.instruction

  const parsed = extractObject(text)
  if (parsed === undefined) return { ok: false, reason: 'unparsable' }

  const instruction = String(parsed.instruction ?? '').trim().slice(0, instructionRange[1])
  if (instruction.length < instructionRange[0]) return { ok: false, reason: 'empty', parsed }
  return { ok: true, node: { instruction } }
}

/**
 * The whole-graph version: a one-line goal becomes a start note and an expected
 * result, which is what `meta.start` and `meta.expectedResult` hold.
 */
const GRAPH_SYSTEM = [
  'You turn a rough goal into the framing of an agent work plan.',
  '',
  'Answer with JSON only, no prose, no code fence:',
  '{',
  '  "start": "the concrete situation today, at most 400 characters",',
  '  "expectedResult": "what is true when the plan is done, at most 400 characters"',
  '}',
  '',
  'Rules:',
  '- "start" describes where the work begins, not a wish.',
  '- "expectedResult" is observable: someone could check it without asking you.',
  '- No extra fields, no explanation.',
].join('\n')

export function buildFramingPrompt(input = {}) {
  const goal = typeof input.goal === 'string' ? input.goal.trim() : ''
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  const lines = []
  if (title.length > 0) lines.push(`The plan is called "${title}".`)
  lines.push('Rough goal from the user:')
  lines.push(goal.length === 0 ? '(nothing yet)' : goal)
  return { system: GRAPH_SYSTEM, user: lines.join('\n'), goal }
}

export function parseFramingReply(text, options = {}) {
  const range = options.range ?? LENGTHS.expectedResult
  const parsed = extractObject(text)
  if (parsed === undefined) return { ok: false, reason: 'unparsable' }
  const start = String(parsed.start ?? '').replace(/\s+/g, ' ').trim().slice(0, range[1])
  const expectedResult = String(parsed.expectedResult ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, range[1])
  if (start.length === 0 || expectedResult.length === 0) return { ok: false, reason: 'empty', parsed }
  return { ok: true, framing: { start, expectedResult } }
}
