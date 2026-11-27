# Prior art

Graphy Planner is not the first tool to draw a plan as a graph, and it is not the
first to keep an agent on a path. This page puts it beside the six things a reader
is most likely to have used, says what each one does better, and says who should
use which. Every claim about an outside tool is a claim about its documented
behaviour at the time of writing, with the page linked; nothing here was tested
from this repository.

The short version: the other tools own execution. This one owns the plan and hands
execution to the agent that is already in the conversation.

## At a glance

| | Where the plan lives | Who moves it | Can refuse a step | Runs your code |
| --- | --- | --- | --- | --- |
| **Graphy Planner** | a JSON file in your workspace | the agent, validated by the host, gated by you | **yes**, three places | no |
| DSH plan mode | a Markdown message in the transcript | nobody — it is text | no | no |
| Todo lists (`todo_write`) | a session projection | the agent, freely | no | no |
| LangGraph | a Python/JS graph object plus a checkpointer | the runtime, per node | yes, inside that graph | yes, by design |
| n8n | a workflow in an n8n instance | the n8n server | partially (branching, not policy) | via nodes and code steps |
| Dify | an app in a Dify workspace | the Dify backend | partially | via code nodes |
| A Markdown plan in a repo | a file you wrote | a human reading it | no | no |

## DeepSeek Harness plan mode

The mode this plugin is built beside, not on top of. `/plan` enters it,
`exit_plan_mode` ends it with a plan "written as markdown and starting with a
heading", and the review offers exactly two verbs: **Approve** and **Keep
planning**. It ships as `@deepseek-ai/dsh-plan-mode`, with the composer-side UI in
`@deepseek-ai/dsh-client-ui-plan`.

**What plan mode does better.** It is frictionless. There is no schema to learn, no
tool to call, no file to name: the agent writes prose and you read it. For a task
with one obvious sequence or none at all — "summarise this directory", "explain
this error" — a graph is pure overhead, and plan mode produces exactly the right
amount of structure. Its review UI also already exists, which is worth something
that a new mode has to earn back.

**What Graphy Planner does that it cannot.** Plan mode's own known limitation is
stated plainly: *"Guidance, not enforcement — plan mode restrains through text
only"*, and *"every tool remains available"*. Nothing in plan mode can stop a tool
call, record which branch was taken, or reflect an edit made after approval. It
also cannot tell you, at the end, what actually happened: the plan is a message,
and the transcript is the audit trail.

**Who should use which.** If the plan fits in a paragraph and the risk of drift is
low, use plan mode. It is one keystroke and no schema. Use Graphy Planner when the
plan has a branch you care about, a step that must not be skipped, or a moment
where a human has to sign off before the work continues — those are exactly the
three things prose cannot hold.

The relationship is deliberately side-by-side, not layered: keeping `/plan`
untouched was a decision ([`decisions.md`](decisions.md), ADR-005), and its cost is
that a prose plan cannot be converted into a graph.

## TodoWrite-style task lists

`todo_write` is the shipped light option: the model writes a list, a dock above the
composer renders it, and the session projection makes it survive a turn or two. In
this workspace `plugins/todo-autoclose/` exists purely because nothing closes the
list when a turn ends.

**What todos do better.** Nothing is faster to write and nothing is easier to read
at a glance. The dock is one line. There is no revision, no approval, no file. For
a five-step task the model will finish in one turn, a todo list is the right
instrument and a graph is a waste of a file.

**What Graphy Planner does that they cannot.** A list is a straight line: it cannot
say "if the tests fail, go back to step 3" and it cannot say "this step must be
finished before that one". It also has no lock — any tool remains available at any
moment, and the list is last-write-wins, so the model may mark three items done in
one write. Graphy Planner's list is derived from the run: `run.path[]` is appended
by the host, one entry per legal move, and a node's allowlist is enforced while the
cursor is on it.

**Who should use which.** Todos for anything the agent will finish in this turn.
A graph when the work spans turns, or when a step has an outcome that changes what
comes next.

## LangGraph

LangGraph is the serious version of the same idea, in Python and JavaScript:
`StateGraph` with typed state, nodes, conditional edges, checkpointers, interrupts
and time travel ([graph API](https://docs.langchain.com/oss/python/langgraph/graph-api),
[interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)).

**What LangGraph does better.** Everything about executing a graph. It has durable
checkpointing with real storage backends and a `thread_id` the docs describe as
"effectively your persistent cursor"; typed state with reducers; human-in-the-loop
interrupts that pause anywhere and resume with a value
(`Command(resume=...)`, plus `response_schema` for typed resume values on recent
versions); streaming; retries; and libraries of prebuilt agents on top. It is a
runtime, and a good one.

**What Graphy Planner does that it cannot.** LangGraph's graph is code you deploy;
its nodes are functions you wrote. That is the right answer when the work is a
program. It is the wrong answer when the work is *the agent in this conversation*:
you cannot hand LangGraph the agent that is already reading your files with its own
tool list, and you cannot review its graph by dragging a box in the chat window. The
concrete differences:

- **The plan is data, not code.** A graph is JSON you can read, diff, commit and
  edit in an overlay without a deploy. That matters for the fifth use case in
  [`use-cases.md`](use-cases.md): a team recipe that lives in the repository.
- **The unit of work is a tool call, not a function.** This plugin's enforcement
  point is `ctx.tools.guard` — the same hook the host uses for its own policies —
  so a plan constrains *the agent's tools*, which is something a graph runtime has
  no opinion about.
- **There is no state to pass.** The node's instruction is prose the agent reads;
  the state is the conversation it already has. Nothing has to be threaded.

**Who should use which.** LangGraph when you are building a product whose control
flow you own and want to run headless, at scale, with a database behind it. Graphy
Planner when you want the agent in front of you to follow a shape you can see and
change, without writing an application.

## n8n

n8n is the mature visual automation tool: "a workflow is a collection of nodes
connected together to automate a process"
([docs](https://docs.n8n.io/build/understand-workflows)). It has hundreds of
integrations, a canvas, an execution history, self-hosting and a large community.

**What n8n does better.** Breadth of connection and operational maturity. If the
task is "when a form is submitted, enrich it, write it to a sheet and post to
Slack", n8n has the nodes, the credentials management, the retries and the
execution log. Its canvas is more capable than this one, and it has been for years.

**What Graphy Planner does that it cannot.** n8n's nodes are integrations; there is
no node kind whose job is "the language model decides how to do this, under these
constraints, with these tools". Graphy Planner's `task` node is exactly that: prose
instruction plus an allowlist, executed by an agent whose freedom is bounded but
whose method is unconstrained. It also lives inside the conversation: the plan
appears where the work is happening, and the fingerprint of a step is a tool call in
the same transcript.

**Who should use which.** n8n for cron jobs, webhooks and third-party plumbing.
Graphy Planner for work that is done by an agent reading and editing files in a
repository under your supervision.

## Dify

Dify is "an open-source platform for building AI applications" — agents, agentic
workflows and chatbots, published as web apps or APIs
([docs](https://docs.dify.ai/en/home)). Its Workflow & Chatflow canvas is the
closest thing in the ecosystem to what this plugin draws.

**What Dify does better.** The whole product around the graph: a hosted workspace, a
visual builder with a schema per node, model and prompt management, knowledge bases,
observability, publishing, and a plugin marketplace. Dify's graph is a deployable
artifact with a team around it; this plugin's graph is a local file with a cursor.

**What Graphy Planner does that it cannot.** Dify's workflows run against *its* LLM
calls, with *its* prompt variables, in *its* process. The graph never constrains
whatever coding agent happens to be editing your repository — and that is the
constraint this plugin exists to add. Dify also has no concept of a per-node tool
allowlist over a host's tool surface, because it does not own that surface.

**Who should use which.** Dify to build and ship an AI application to other people.
Graphy Planner to keep one agent honest inside one workspace while you watch.

## A plain Markdown plan in a repository

The baseline, and the honest competitor. `docs/plans/2026-03-migration.md` with a
numbered list, committed and reviewed like code.

**What a Markdown plan does better.** It has zero adoption cost and it is already
the format your team reviews. Any editor renders it; any diff tool shows the change;
no plugin has to be installed. For a plan whose main audience is people, this is
still the best format, and nothing here replaces it.

**What Graphy Planner does that it cannot.** A Markdown plan cannot refuse anything.
It is prose, and prose does not gate a tool call. It also cannot record what
happened without someone writing it down afterwards — and people do not. Graphy
Planner's file carries `run.path[]`: each step with its outcome, timestamp, the
edge taken and the evidence noted at the time. That record is written by the host as
the work happens, which is the difference between a plan and a log of one.

The two are not exclusive. A graph committed as `.dsh/plan-graph/release.json` *is*
a Markdown plan's sibling — reviewable in a pull request, but executable — and
[`use-cases.md`](use-cases.md) Case 5 describes exactly that arrangement.

**Who should use which.** Markdown when the plan is for people to read. A graph when
the plan is also for the agent to obey.

## What this comparison is not

It is not a claim that Graphy Planner is better than any of these. It is narrower
than all of them in scope and younger than all of them. What it has that none of
them has is the combination the invariant names: the plan is a file the agent
reads, and the host is positioned to refuse the move. Plan mode has the position and
not the shape; LangGraph has the shape and not the position; n8n and Dify have both
in their own process and neither in yours; Markdown has the file and nothing else.
