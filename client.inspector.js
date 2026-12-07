/**
 * The sentence to show when a model-backed button did not produce its result.
 *
 * The host returns `{ ok: false, message }` with a message that names the exact
 * failure (no model selected, adapter error, empty reply, unparsable reply).
 * Falling back to a generic sentence is correct only when the host said nothing
 * at all, which is why the fallback is last rather than first.
 */
function refusalNote(props, result, fallbackKey) {
  const message = result && typeof result.message === 'string' ? result.message.trim() : '';
  if (message.length > 0) return message;
  return props.t(fallbackKey);
}

/**
 * Graphy Planner — node and edge inspector.
 *
 * A package-local lazy chunk loaded by `client.js` with
 * `require.async('./client.inspector.js')` alongside the canvas. It renders the
 * right-hand pane of the editor: the fields of whatever is selected, or the
 * `editor.emptySelection` line when nothing is.
 *
 * Every control is hand-rolled — no Harness client package is required at
 * runtime — and every label comes from the locale dictionaries. Text fields
 * buffer their keystrokes and commit on blur or Enter, so one edit is one undo
 * step instead of one per character.
 */

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  chunk: 'client.inspector.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useRef, useEffect, useCallback } = React;

    const EDGE_KINDS = ['always', 'success', 'failure', 'predicate', 'option'];

    const CSS = `
.pg-insp { display: flex; flex-direction: column; gap: 12px; padding: 12px; }
.pg-insp-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pg-insp-title { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.pg-insp-sub { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.pg-insp-field { display: flex; flex-direction: column; gap: 4px; }
.pg-insp-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.pg-insp-input, .pg-insp-textarea, .pg-insp-select {
  appearance: none; font: inherit; font-size: 12px; line-height: 1.4;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; padding: 5px 8px; width: 100%;
  box-sizing: border-box;
}
.pg-insp-textarea { min-height: 52px; resize: vertical; }
.pg-insp-input:focus-visible, .pg-insp-textarea:focus-visible, .pg-insp-select:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px; border-color: var(--dsw-alias-brand-primary);
}
.pg-insp-select { cursor: pointer; }
.pg-insp-row { display: flex; gap: 8px; }
.pg-insp-row > * { flex: 1 1 0; min-width: 0; }
.pg-insp-hint { font-size: 11px; color: var(--dsw-alias-label-caption); }
.pg-insp-sep { height: 0.5px; background: var(--dsw-alias-border-l1); margin: 2px 0; }
.pg-insp-foot { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
.pg-insp-empty { padding: 16px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.pg-insp-ai { display: flex; flex-direction: column; gap: 6px; padding: 8px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; }
.pg-insp-ai-toggle { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.pg-insp-ai-toggle:disabled { cursor: default; opacity: 0.6; }
.pg-insp-ai-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.pg-insp-ai-caret { flex: none; font-size: 13px; line-height: 1; color: var(--dsw-alias-label-tertiary); }
.pg-insp-ai-body { display: flex; flex-direction: column; gap: 6px; }
.pg-insp-ai-title { font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.pg-insp-ai-actions { display: flex; align-items: center; gap: 8px; }
.pg-insp-ai-note { font-size: 11px; color: var(--dsw-alias-label-caption); }
.pg-insp-ai-error { font-size: 11px; color: var(--dsw-alias-state-error-primary); }
.pg-insp-btn { height: 24px; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.pg-insp-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.pg-insp-btn:disabled { opacity: 0.55; cursor: default; }
.pg-insp-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.pg-insp-btn--primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 600; }
.pg-insp-btn--primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); opacity: 0.88; }
.pg-insp-framing { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-bottom: 0.5px solid var(--dsw-alias-border-l1); }
.pg-insp-state { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.pg-insp-now { display: flex; flex-direction: column; gap: 5px; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.pg-insp-now-line { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.pg-insp-now-name { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.pg-insp-now-body { font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-primary); white-space: pre-wrap; word-break: break-word; }
.pg-insp-now-fact { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; word-break: break-word; }
.pg-insp-now-missing { font-size: 10px; line-height: 1.4; color: var(--dsw-alias-label-caption); }
.pg-insp-now-text--quiet { color: var(--dsw-alias-label-secondary); }
.pg-insp-edit { display: flex; flex-direction: column; gap: 6px; }
.pg-insp-edit-actions { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
.pg-insp-more { display: flex; flex-direction: column; gap: 10px; padding-top: 2px; }
.pg-insp-more-toggle { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; padding: 6px 0; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer; text-align: left; }
.pg-insp-more-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.pg-insp-caret { flex: none; font-size: 13px; line-height: 1; color: var(--dsw-alias-label-tertiary); }
`;

    /**
     * Buffered field state. The external value wins whenever the field is not
     * focused, so an undo or a reload is reflected instead of being overwritten
     * by a stale local draft.
     */
    function useDraft(value, commit) {
      const [draft, setDraft] = useState(value === null || value === undefined ? '' : String(value));
      const focusedRef = useRef(false);
      const latestRef = useRef(draft);

      latestRef.current = draft;

      useEffect(() => {
        if (focusedRef.current) return;
        setDraft(value === null || value === undefined ? '' : String(value));
      }, [value]);

      const onFocus = useCallback(() => {
        focusedRef.current = true;
      }, []);

      const onBlur = useCallback(() => {
        focusedRef.current = false;
        const next = latestRef.current;
        const previous = value === null || value === undefined ? '' : String(value);
        if (next !== previous) commit(next);
      }, [commit, value]);

      const onChange = useCallback((event) => {
        setDraft(event.target.value);
      }, []);

      return { value: draft, onChange, onFocus, onBlur, onKeyDown: null };
    }

    function Label(props) {
      return h('label', { className: 'pg-insp-label', htmlFor: props.id }, props.children);
    }

    function TextField(props) {
      const field = useDraft(props.value, props.onCommit);
      return h(
        'div',
        { className: 'pg-insp-field' },
        h(Label, { id: props.id }, props.label),
        h('input', {
          id: props.id,
          className: 'pg-insp-input',
          type: 'text',
          value: field.value,
          placeholder: props.placeholder || '',
          onChange: field.onChange,
          onFocus: field.onFocus,
          onBlur: field.onBlur,
          onKeyDown: (event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }
        })
      );
    }

    function TextArea(props) {
      const field = useDraft(props.value, props.onCommit);
      return h(
        'div',
        { className: 'pg-insp-field' },
        h(Label, { id: props.id }, props.label),
        h('textarea', {
          id: props.id,
          className: 'pg-insp-textarea',
          value: field.value,
          placeholder: props.placeholder || '',
          onChange: field.onChange,
          onFocus: field.onFocus,
          onBlur: field.onBlur
        }),
        props.hint ? h('div', { className: 'pg-insp-hint' }, props.hint) : null
      );
    }

    function SelectField(props) {
      return h(
        'div',
        { className: 'pg-insp-field' },
        h(Label, { id: props.id }, props.label),
        h(
          'select',
          {
            id: props.id,
            className: 'pg-insp-select',
            value: props.value,
            onChange: (event) => props.onChange(event.target.value)
          },
          props.options.map((option) =>
            h('option', { key: option.value, value: option.value }, option.label)
          )
        )
      );
    }

    /**
     * Expand a rough note into the three fields a step actually needs. The
     * model call is made by the host (`bridge.expand`); this component only
     * collects the note, states what happened, and hands the result to
     * `onApply` so the edit lands as ONE undo step in the canvas history.
     */
    function ExpandBlock(props) {
      const [phrase, setPhrase] = useState('');
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      const [failed, setFailed] = useState(false);
      const [showing, setShowing] = useState(false);
      const aliveRef = useRef(true);

      useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
        };
      }, []);

      const run = useCallback(() => {
        if (busy) return;
        const text = String(phrase || '').trim();
        if (!text) {
          setFailed(true);
          setNote(props.t('editor.phraseEmpty'));
          return;
        }
        setBusy(true);
        setFailed(false);
        setNote('');
        Promise.resolve()
          .then(() => props.onExpand({ phrase: text, kind: props.kind, title: props.title }))
          .then((result) => {
            if (!aliveRef.current) return;
            const node = result && result.node ? result.node : null;
            if (!node) {
              setFailed(true);
              // The host already said which failure this is, in one sentence.
              // Showing a fixed string here was hiding the reason.
              setNote(refusalNote(props, result, 'error.PLAN_GRAPH_NO_MODEL'));
              return;
            }
            /* Only the instruction comes back. The name and the kind are the
             * person's, so a reply can never quietly rename the step they are
             * looking at. */
            props.onApply({ instruction: node.instruction });
            setPhrase('');
            setNote(props.t('editor.phraseApplied'));
          })
          .catch((error) => {
            if (!aliveRef.current) return;
            const code = error && error.code ? String(error.code) : '';
            setFailed(true);
            setNote(
              (code && props.t('error.' + code)) ||
                (error && error.message ? String(error.message) : props.t('error.generic'))
            );
          })
          .then(() => {
            if (aliveRef.current) setBusy(false);
          });
      }, [busy, phrase, props]);

      return h(
        'div',
        { className: 'pg-insp-ai' },
        /* Collapsed by default. A node is usually edited by typing into the
         * fields above; the model is an occasional tool, so its box must not sit
         * open in the pane competing with them. Pressing the header opens it. */
        h(
          'button',
          {
            type: 'button',
            className: 'pg-insp-ai-toggle',
            'data-pg': 'expand-toggle',
            'aria-expanded': showing ? 'true' : 'false',
            disabled: busy,
            onClick: () => {
              setShowing((open) => !open);
              setFailed(false);
              setNote('');
            }
          },
          h('span', { className: 'pg-insp-ai-title' }, props.t('action.expand')),
          h('span', { className: 'pg-insp-ai-caret', 'aria-hidden': 'true' }, showing ? '\u2212' : '+')
        ),
        showing
          ? h(
              'div',
              { className: 'pg-insp-ai-body' },
              h('textarea', {
                className: 'pg-insp-textarea',
                'aria-label': props.t('editor.phrase'),
                value: phrase,
                placeholder: props.t('editor.phraseHint'),
                rows: 2,
                autoFocus: true,
                onChange: (event) => setPhrase(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    run();
                  }
                }
              }),
              h(
                'div',
                { className: 'pg-insp-ai-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-insp-btn',
                    'data-pg': 'expand-run',
                    disabled: busy,
                    onClick: run
                  },
                  busy ? props.t('editor.phraseWorking') : props.t('action.expand')
                ),
                note ? h('span', { className: failed ? 'pg-insp-ai-error' : 'pg-insp-ai-note' }, note) : null
              )
            )
          : null
      );
    }

    /**
     * The plan's own framing: where the run starts and what a finished run
     * should have produced. Shown when nothing is selected, because it belongs
     * to the plan rather than to any one step.
     */
    function FramingFields(props) {
      const meta = props.meta || {};
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      const [failed, setFailed] = useState(false);
      const aliveRef = useRef(true);

      useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
        };
      }, []);

      const draft = useCallback(() => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        setNote('');
        Promise.resolve()
          .then(() =>
            props.onFrame({
              title: props.title,
              /* Also sent as `goal`: the host prefers an explicit goal when one
               * is present, and falls back to these two fields otherwise. */
              goal: [meta.start || '', meta.expectedResult || ''].filter(Boolean).join('\n'),
              start: meta.start || '',
              expectedResult: meta.expectedResult || ''
            })
          )
          .then((result) => {
            if (!aliveRef.current) return;
            const framing = result && result.framing ? result.framing : null;
            if (!framing) {
              setFailed(true);
              setNote(refusalNote(props, result, 'error.PLAN_GRAPH_NO_MODEL'));
              return;
            }
            props.onApply({
              start: framing.start,
              expectedResult: framing.expectedResult
            });
            setNote(props.t('editor.phraseApplied'));
          })
          .catch((error) => {
            if (!aliveRef.current) return;
            const code = error && error.code ? String(error.code) : '';
            setFailed(true);
            setNote(
              (code && props.t('error.' + code)) ||
                (error && error.message ? String(error.message) : props.t('error.generic'))
            );
          })
          .then(() => {
            if (aliveRef.current) setBusy(false);
          });
      }, [busy, meta.start, meta.expectedResult, props]);

      return h(
        'div',
        { className: 'pg-insp' },
        h(
          'div',
          { className: 'pg-insp-head' },
          h('span', { className: 'pg-insp-title' }, props.t('editor.planFraming')),
          h('span', { className: 'pg-insp-sub' }, props.t('editor.emptySelection'))
        ),
        h(TextField, {
          id: 'pg-plan-start',
          label: props.t('editor.startField'),
          value: meta.start || '',
          onCommit: (value) => props.onApply({ start: value ? value.slice(0, 400) : null })
        }),
        h(TextArea, {
          id: 'pg-plan-expected',
          label: props.t('editor.expectedResult'),
          value: meta.expectedResult || '',
          onCommit: (value) => props.onApply({ expectedResult: value ? value.slice(0, 400) : null })
        }),
        h(
          'div',
          { className: 'pg-insp-ai-actions' },
          h(
            'button',
            { type: 'button', className: 'pg-insp-btn', 'data-pg': 'frame-run', disabled: busy, onClick: draft },
            busy ? props.t('editor.phraseWorking') : props.t('action.framing')
          ),
          note ? h('span', { className: failed ? 'pg-insp-ai-error' : 'pg-insp-ai-note' }, note) : null
        )
      );
    }

    /**
     * A text box that changes nothing until the reader says so.
     *
     * `useDraft` above commits on blur, which suits a form where every field is
     * an edit. This pane has exactly ONE editable field on purpose, so it gets
     * an explicit Submit and an explicit Revert instead: typing into it must not
     * be able to change the plan by accident, and the read-only card above it
     * always shows the committed truth.
     */
    function SubmittedField(props) {
      const [draft, setDraft] = useState(props.value === null || props.value === undefined ? '' : String(props.value));
      const current = props.value === null || props.value === undefined ? '' : String(props.value);
      const dirty = draft !== current;

      useEffect(() => {
        setDraft(current);
      }, [current]);

      const submit = useCallback(() => {
        if (!dirty) return;
        props.onSubmit(draft);
      }, [dirty, draft, props.onSubmit]);

      /* The box is as tall as what is in it. A fixed 64px box holding a six
       * line instruction shows three lines and a clipped edge, which reads as
       * "there is more text but you cannot reach it" rather than as a field. */
      const rows = Math.min(14, Math.max(3, draft.split('\n').reduce(
        (count, line) => count + Math.max(1, Math.ceil(line.length / 46)),
        0
      )));

      return h(
        'div',
        { className: 'pg-insp-edit' },
        h(Label, { id: props.id }, props.label),
        h('textarea', {
          id: props.id,
          className: 'pg-insp-textarea',
          rows: rows,
          value: draft,
          placeholder: props.placeholder || '',
          onChange: (event) => setDraft(event.target.value)
        }),
        h(
          'div',
          { className: 'pg-insp-edit-actions' },
          dirty ? h('span', { className: 'pg-insp-hint' }, props.t('editor.unsaved')) : null,
          h(
            'button',
            { type: 'button', className: 'pg-insp-btn', 'data-pg': 'revert', disabled: !dirty, onClick: () => setDraft(current) },
            props.t('action.revert')
          ),
          h(
            'button',
            { type: 'button', className: 'pg-insp-btn pg-insp-btn--primary', 'data-pg': 'submit', disabled: !dirty, onClick: submit },
            props.t('action.submit')
          )
        )
      );
    }

    /**
     * The step in one glance: who it is, and the facts the box below cannot
     * show.
     *
     * Three versions of this card were too long. Six labelled rows is a form; a
     * row per empty field is three lines of "you did not fill this in"; and the
     * third repeated the instruction that the editable box directly underneath
     * was already showing, word for word, which is the worst of the three — the
     * same sentence twice reads as two different things you must reconcile.
     *
     * So the instruction is printed ONCE, by the box that edits it. This card
     * carries only what that box cannot: the kind, the name, and the facts the
     * step does not set, collapsed into one quiet line.
     */
    function NowCard(props) {
      const node = props.node;
      const t = props.t;
      const missing = [];
      if (!node.acceptance) missing.push(t('editor.acceptance'));
      if (!Array.isArray(node.tools) || node.tools.length === 0) missing.push(t('editor.tools'));
      if (!node.note) missing.push(t('editor.note'));

      return h(
        'div',
        { className: 'pg-insp-now', 'aria-label': t('editor.nowTitle') },
        h(
          'div',
          { className: 'pg-insp-now-line' },
          h('span', { className: 'pg-insp-sub' }, t('nodeKind.' + node.kind)),
          h('span', { className: 'pg-insp-now-name' }, node.title || node.id)
        ),
        /* The box below shows the instruction, so this card only speaks when
         * there is none to show — otherwise the reader sees the same sentence
         * twice and has to work out whether they differ. */
        node.instruction
          ? null
          : h('div', { className: 'pg-insp-now-body pg-insp-now-text--quiet' }, t('editor.noInstruction')),
        node.acceptance ? h('div', { className: 'pg-insp-now-fact' }, t('editor.acceptance') + ': ' + node.acceptance) : null,
        node.note ? h('div', { className: 'pg-insp-now-fact' }, t('editor.note') + ': ' + node.note) : null,
        Array.isArray(node.tools) && node.tools.length > 0
          ? h('div', { className: 'pg-insp-now-fact' }, t('editor.tools') + ': ' + node.tools.join(', '))
          : null,
        missing.length > 0
          ? h('div', { className: 'pg-insp-now-missing' }, t('editor.notSet') + ' ' + missing.join(' \u00b7 '))
          : null
      );
    }

    /**
     * Text fields that are genuinely secondary — the title, the step kind, the
     * tools allow-list and the short note — live behind one disclosure. Nobody
     * reaches for them while reading a plan, and a pane that always shows them
     * buries the one field that matters underneath five that do not.
     */
    function MoreFields(props) {
      const node = props.node;
      const t = props.t;
      const idPrefix = 'pg-node-' + node.id;
      const [showing, setShowing] = useState(false);
      const toolsText = Array.isArray(node.tools) ? node.tools.join('\n') : '';

      const commitTools = useCallback(
        (text) => {
          const lines = String(text)
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 24);
          if (!lines.length) return;
          props.onUpdateNode(node.id, { tools: lines });
        },
        [node.id, props.onUpdateNode]
      );

      return h(
        'div',
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'pg-insp-more-toggle',
            'data-pg': 'more-toggle',
            'aria-expanded': showing ? 'true' : 'false',
            onClick: () => setShowing(!showing)
          },
          h('span', null, t('editor.moreFields')),
          h('span', { className: 'pg-insp-caret', 'aria-hidden': 'true' }, showing ? '\u2212' : '+')
        ),
        showing
          ? h(
              'div',
              { className: 'pg-insp-more' },
              h(TextField, {
                id: idPrefix + '-title',
                label: t('editor.titleField'),
                value: node.title,
                onCommit: (value) => props.onUpdateNode(node.id, { title: value.slice(0, 80) })
              }),
              h(TextField, {
                id: idPrefix + '-acceptance',
                label: t('editor.acceptance'),
                value: node.acceptance || '',
                onCommit: (value) => props.onUpdateNode(node.id, { acceptance: value ? value.slice(0, 400) : null })
              }),
              h(TextArea, {
                id: idPrefix + '-tools',
                label: t('editor.tools'),
                value: toolsText,
                hint: t('editor.toolsHint'),
                onCommit: commitTools
              }),
              h(TextField, {
                id: idPrefix + '-note',
                label: t('editor.note'),
                value: node.note || '',
                onCommit: (value) => props.onUpdateNode(node.id, { note: value ? value.slice(0, 400) : null })
              })
            )
          : null
      );
    }

    /**
     * The node pane. Deliberately small: one read-only card of what this step
     * asks for right now, one box to rewrite it with, one Submit — then the AI
     * expander and the secondary fields, each behind its own disclosure.
     * Everything else moved into the canvas or into `plan_graph_edit`.
     */
    function NodeFields(props) {
      const node = props.node;
      const t = props.t;

      return h(
        'div',
        { className: 'pg-insp' },
        h(
          'div',
          { className: 'pg-insp-head' },
          h('span', { className: 'pg-insp-state' }, t('nodeState.' + (props.nodeState || 'pending'))),
          h('span', { className: 'pg-insp-sub' }, node.id)
        ),
        h(NowCard, { node: node, t: t }),
        h(SubmittedField, {
          id: 'pg-node-' + node.id + '-instruction',
          label: t('editor.editInstruction'),
          value: node.instruction,
          placeholder: t('editor.instructionPlaceholder'),
          t: t,
          onSubmit: (value) => props.onUpdateNode(node.id, { instruction: value.slice(0, 2000) })
        }),
        h(ExpandBlock, {
          t: t,
          kind: node.kind,
          title: node.title,
          onExpand: props.onExpand,
          onApply: (patch) => props.onUpdateNode(node.id, patch)
        }),
        h(MoreFields, { node: node, t: t, onUpdateNode: props.onUpdateNode }),
        /* The step kind is not a field. Retyping a step has rules — leaving a
         * decision rewrites its branches — and the canvas already enforces them
         * for every entry point, so the way to do it is to right-click the step
         * rather than to pick from a list here that cannot. */
        h('div', { className: 'pg-insp-hint' }, t('editor.rightClickHint')),
        h('div', { className: 'pg-insp-sep' }),
        h(
          'div',
          { className: 'pg-insp-foot' },
          h('button', { type: 'button', className: 'pg-btn', 'data-pg': 'delete-node', onClick: props.onDelete }, t('action.delete'))
        )
      );
    }

    function EdgeFields(props) {
      const edge = props.edge;
      const t = props.t;
      const idPrefix = 'pg-edge-' + edge.id;
      const condition = edge.condition && typeof edge.condition === 'object' ? edge.condition : null;
      const tier = condition && condition.tier === 'host' ? 'host' : 'judged';

      const setKind = useCallback(
        (kind) => {
          const patch = { kind: kind };
          if (kind === 'predicate' && !condition) patch.condition = { tier: 'judged', text: '' };
          if (kind !== 'predicate') patch.condition = null;
          if (kind === 'option' && !edge.label) patch.label = t('edgeKind.option');
          if (kind !== 'option') patch.label = null;
          props.onUpdateEdge(edge.id, patch);
        },
        [condition, edge.id, edge.label, props.onUpdateEdge, t]
      );

      const setTier = useCallback(
        (next) => {
          props.onUpdateEdge(edge.id, {
            condition: next === 'host' ? { tier: 'host', check: 'path_exists', path: '' } : { tier: 'judged', text: '' }
          });
        },
        [edge.id, props.onUpdateEdge]
      );

      return h(
        'div',
        { className: 'pg-insp' },
        h(
          'div',
          { className: 'pg-insp-head' },
          h('span', { className: 'pg-insp-title' }, t('editor.inspector')),
          h('span', { className: 'pg-insp-sub' }, edge.id + ' · ' + edge.from + ' → ' + edge.to)
        ),
        h(SelectField, {
          id: idPrefix + '-kind',
          label: t('editor.condition'),
          value: edge.kind,
          options: EDGE_KINDS.map((kind) => ({ value: kind, label: t('edgeKind.' + kind) })),
          onChange: setKind
        }),
        edge.kind === 'option'
          ? h(TextField, {
              id: idPrefix + '-label',
              label: t('editor.label'),
              value: edge.label || '',
              onCommit: (value) => props.onUpdateEdge(edge.id, { label: value.slice(0, 40) })
            })
          : null,
        edge.kind === 'predicate'
          ? h(
              'div',
              null,
              h(SelectField, {
                id: idPrefix + '-tier',
                label: t('editor.condition'),
                value: tier,
                options: [
                  { value: 'host', label: t('condition.host') },
                  { value: 'judged', label: t('condition.judged') }
                ],
                onChange: setTier
              }),
              tier === 'host'
                ? h(
                    'div',
                    null,
                    h(SelectField, {
                      id: idPrefix + '-check',
                      label: t('condition.host'),
                      value: condition && condition.check === 'path_missing' ? 'path_missing' : 'path_exists',
                      options: [
                        { value: 'path_exists', label: t('condition.filePresent') },
                        { value: 'path_missing', label: t('condition.fileAbsent') }
                      ],
                      onChange: (value) =>
                        props.onUpdateEdge(edge.id, {
                          condition: {
                            tier: 'host',
                            check: value,
                            path: condition && typeof condition.path === 'string' ? condition.path : ''
                          }
                        })
                    }),
                    h(TextField, {
                      id: idPrefix + '-path',
                      label: t('editor.condition'),
                      value: condition && typeof condition.path === 'string' ? condition.path : '',
                      placeholder: 'docs/design.md',
                      onCommit: (value) =>
                        props.onUpdateEdge(edge.id, {
                          condition: {
                            tier: 'host',
                            check: condition && condition.check === 'path_missing' ? 'path_missing' : 'path_exists',
                            path: value.slice(0, 240)
                          }
                        })
                    })
                  )
                : h(TextArea, {
                    id: idPrefix + '-text',
                    label: t('condition.judged'),
                    value: condition && typeof condition.text === 'string' ? condition.text : '',
                    onCommit: (value) =>
                      props.onUpdateEdge(edge.id, { condition: { tier: 'judged', text: value.slice(0, 280) } })
                  })
            )
          : null,
        h('div', { className: 'pg-insp-sep' }),
        h(
          'div',
          { className: 'pg-insp-foot' },
          h(
            'button',
            { type: 'button', className: 'pg-btn', onClick: props.onDelete },
            t('action.delete')
          )
        )
      );
    }

    function Inspector(props) {
      const t = props.t;
      const titleRef = useRef(null);
      const token = props.focusToken;

      useEffect(() => {
        if (!token) return;
        const element = titleRef.current;
        if (element && typeof element.focus === 'function') {
          try {
            const input = element.querySelector('input, textarea, select');
            if (input) input.focus();
            else element.focus();
          } catch (error) {
            /* focus is a nicety, never a failure */
          }
        }
      }, [token]);

      const node = props.node && typeof props.node === 'object' ? props.node : null;
      const edge = props.edge && typeof props.edge === 'object' ? props.edge : null;

      if (!node && !edge) {
        /* Nothing selected is where the plan as a whole is edited: its framing
         * (where the run starts, what it should produce) belongs to no node. */
        return h(
          'div',
          { ref: titleRef },
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'pg-insp-empty' }, t('editor.emptySelection')),
          props.onFrame && props.onApplyFraming
            ? h(FramingFields, {
                t: t,
                title: props.graphTitle || '',
                meta: props.meta || {},
                onFrame: props.onFrame,
                onApply: props.onApplyFraming
              })
            : null
        );
      }

      return h(
        'div',
        { ref: titleRef },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        node
          ? h(NodeFields, {
              key: 'node-' + node.id,
              node: node,
              t: t,
              nodeState: props.nodeState,
              onUpdateNode: props.onUpdateNode,
              onDelete: props.onDelete,
              onExpand: props.onExpand
            })
          : h(EdgeFields, {
              key: 'edge-' + edge.id,
              edge: edge,
              t: t,
              onUpdateEdge: props.onUpdateEdge,
              onDelete: props.onDelete
            })
      );
    }

    return { NAME: 'plan-graph.inspector', CSS: CSS, Inspector: Inspector };
  }
});
