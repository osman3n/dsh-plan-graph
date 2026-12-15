/**
 * The sentence to show when a model-backed button did not produce its result.
 *
 * The host returns `{ ok: false, message }` with a message that names the exact
 * failure (no model selected, adapter error, empty reply, unparsable reply).
 * Falling back to a generic sentence is correct only when the host said nothing
 * at all, which is why the fallback is last rather than first.
 */
/* A refusal arrives as a thrown Error carrying the host's `code`.
 *
 * Building the sentence at each call site, as four copies once did, is wrong
 * three ways: the values handed over were literals rather than the refusal's
 * own; a template with nothing to substitute comes back with its braces still
 * on; and a code with no sentence in the table painted the key.
 *
 * Two rules keep this honest. A placeholder is filled from the host's
 * `details`, never from a guess at the call site: a template's `{revision}`
 * and the host's `details.revision` can mean different revisions, and when
 * they do, the template is describing the older one. And when a placeholder
 * cannot be filled the template is abandoned for the host's own `message`,
 * because the host writes a complete sentence for every refusal it can send
 * and half a template with "null" in it is worse than the sentence it replaced.
 *
 * The chunks cannot share code, so this function exists three times — here,
 * in `client.canvas.js` and in `client.inspector.js`. `tests/refusal-text.mjs`
 * holds the copies to each other and fails if they drift. */
function refusalText(error, t) {
  const code = error && error.code ? String(error.code) : '';
  const details = error && error.details && typeof error.details === 'object' ? error.details : null;
  const template = code ? t('error.' + code) : '';
  /* One problem reads "The plan has 1 problem. Fix it", not "1 problems. Fix
   * them": the dictionary carries the singular beside the plural for this
   * one code, and the count the host sent picks between them. An older
   * table without the partner keeps the plural sentence, never its key. */
  const problems = details && Array.isArray(details.problems) ? details.problems.length : error && error.count;
  const singular = code === 'PLAN_GRAPH_INVALID' && problems === 1 ? t('error.PLAN_GRAPH_INVALID_ONE') : '';
  const sentence = singular && singular !== 'error.PLAN_GRAPH_INVALID_ONE' ? singular : template;
  const fallback = (error && error.message ? String(error.message) : '') || t('error.generic');
  if (!sentence || sentence === 'error.' + code) return fallback;
  let complete = true;
  const filled = sentence.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => {
    let value = details ? details[name] : undefined;
    if (name === 'count' && !Number.isSafeInteger(value)) {
      value = details && Array.isArray(details.problems) ? details.problems.length : (error && error.count);
    }
    if (value === undefined || value === null) {
      complete = false;
      return match;
    }
    return String(value);
  });
  return complete ? filled : fallback;
}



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
.pg-insp-sub { font-size: 11px; color: var(--pg-text-dim); }
.pg-insp-field { display: flex; flex-direction: column; gap: 4px; }
.pg-insp-wires { display: flex; flex-direction: column; gap: 2px; }
.pg-insp-wires-head { font-size: 10px; color: var(--pg-text-dim); }
.pg-insp-wire { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 24px; padding: 2px 6px; border: 0.5px solid transparent; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.pg-insp-wire:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-border-l2); }
.pg-insp-wire:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.pg-insp-wire-mark { flex: none; color: var(--pg-text-dim); font-size: 11px; }
.pg-insp-wire-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pg-insp-wire-kind { flex: none; color: var(--pg-text-dim); font-size: 11px; }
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
/* Measured: the two selects in this pane carried a pointer cursor and no
 * hover rule, so the only controls that open a list looked exactly like the
 * boxes beside them until they were pressed. */
.pg-insp-select:hover { border-color: var(--dsw-alias-border-l3); background: var(--dsw-alias-interactive-bg-hover); }
/* appearance none is what makes a select match the inputs beside it, and it
 * is also what erases the one mark that says "this opens a list". Measured on
 * the connection pane: the only control in the pane rendered as a plain box
 * reading "On failure", so nothing on screen said it was a menu. The arrow is
 * a character in the wrapper rather than a background image so it inherits the
 * theme colour instead of a baked-in one, and pointer-events none keeps the
 * press going to the select underneath it. */
.pg-insp-select-wrap { position: relative; display: flex; flex: 1 1 auto; min-width: 0; align-items: center; }
.pg-insp-select-wrap .pg-insp-select { padding-right: 24px; }
.pg-insp-select-wrap::after {
  content: '\u25be'; position: absolute; right: 8px; pointer-events: none;
  font-size: 10px; line-height: 1; color: var(--pg-text-dim);
}
.pg-insp-connect { display: flex; gap: 6px; align-items: center; }
/* The picker is the last row of the connections section, not a section of
 * its own: it keeps the section's rhythm instead of adding a second heading. */
.pg-insp-connect-row { display: flex; flex-direction: column; gap: 4px; margin-top: 2px; }
.pg-insp-connect select { flex: 1 1 auto; min-width: 0; }
.pg-insp-connect button { flex: none; }
.pg-insp-row { display: flex; gap: 8px; }
.pg-insp-row > * { flex: 1 1 0; min-width: 0; }
.pg-insp-hint { font-size: 11px; color: var(--pg-text-dimmer); }
.pg-insp-sep { height: 0.5px; background: var(--dsw-alias-border-l1); margin: 2px 0; }
.pg-insp-empty { padding: 16px; font-size: 12px; color: var(--pg-text-dim); }
/* One gesture, one shape. This was a bordered box holding a single 24px
 * row while More, four lines below, was a bare row: the same disclosure
 * drawn two ways 8px apart. Measured before, it was 42px tall in a 1px
 * box at a 13px font, against 28px at 11px with no box. */
.pg-insp-ai { display: flex; flex-direction: column; gap: 6px; }
.pg-insp-ai-toggle { display: flex; align-items: center; justify-content: flex-start; gap: 5px; width: 100%; padding: 6px 0; border: 0; border-radius: 4px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer; text-align: left; }
.pg-insp-ai-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); }
.pg-insp-ai-toggle:disabled { cursor: default; opacity: 0.6; }
.pg-insp-ai-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.pg-insp-ai-caret { flex: none; font-size: 10px; line-height: 1; color: var(--pg-text-dim); }
.pg-insp-ai-body { display: flex; flex-direction: column; gap: 6px; }
.pg-insp-ai-title { font-size: 11px; font-weight: 400; color: inherit; }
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
.pg-insp-now-line { display: flex; align-items: baseline; gap: 6px; min-width: 0; flex-wrap: wrap; }
.pg-insp-dismiss { margin-left: auto; flex: none; align-self: center; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--pg-text-dim); font: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.pg-insp-dismiss:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.pg-insp-dismiss:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.pg-insp-now-name { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.pg-insp-now-body { font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-primary); white-space: pre-wrap; word-break: break-word; }
.pg-insp-now-fact { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; word-break: break-word; }
.pg-insp-now-missing { font-size: 10px; line-height: 1.4; color: var(--pg-text-dimmer); }
.pg-insp-now-text--quiet { color: var(--dsw-alias-label-secondary); }
.pg-insp-edit { display: flex; flex-direction: column; gap: 6px; }
.pg-insp-edit-actions { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
    .pg-insp-edit-actions .pg-insp-hint { margin-right: auto; }
    .pg-insp-edit-actions .pg-insp-hint:empty { display: none; }
.pg-insp-more { display: flex; flex-direction: column; gap: 10px; padding-top: 2px; }
.pg-insp-more-toggle { display: flex; align-items: center; justify-content: flex-start; gap: 5px; width: 100%; padding: 6px 0; border: 0; border-radius: 4px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer; text-align: left; }
.pg-insp-more-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); }
.pg-insp-more-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.pg-insp-caret { flex: none; font-size: 10px; line-height: 1; color: var(--pg-text-dim); }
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
          'div',
          { className: 'pg-insp-select-wrap' },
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
            setFailed(true);
            setNote(refusalText(error, props.t));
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
          h('span', { className: 'pg-insp-ai-caret', 'aria-hidden': 'true' }, showing ? '\u25be' : '\u25b8')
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
                    onClick: run,
                    'aria-keyshortcuts': 'Control+Enter Meta+Enter'
                  },
                  busy ? props.t('editor.phraseWorking') : props.t('editor.phraseRun')
                ),
                note ? h('span', { className: failed ? 'pg-insp-ai-error' : 'pg-insp-ai-note' }, note) : null
              )
            )
          : null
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
      /* The canvas holds this box's text while the pane is unmounted, so a
       * selection change or the pane's cross does not throw the sentence away.
       * Measured before it: the same text died on both, silently. */
      const held = typeof props.held === 'string' ? props.held : null;
      const [draft, setDraft] = useState(
        held !== null ? held : props.value === null || props.value === undefined ? '' : String(props.value)
      );
      const current = props.value === null || props.value === undefined ? '' : String(props.value);
      const dirty = draft !== current;

      useEffect(() => {
        /* A held draft is the canvas keeping what was typed while this pane was
         * unmounted; syncing from the document would throw it away on every
         * remount, which is exactly the loss this is here to prevent. */
        if (held !== null) return;
        setDraft(current);
      }, [current, held]);

      /* Approving sends the document, not the boxes: a box holding text the
       * document does not have yet would be dropped by that press without a
       * word. The canvas owns the decision buttons, so it is told which boxes
       * are holding something back. */
      useEffect(() => {
        if (typeof props.onDirty !== 'function') return undefined;
        /* The text travels with the flag: the canvas keeps it so the box can be
         * rebuilt with what was typed, and so the frame knows the working copy
         * is not empty. */
        props.onDirty(props.id, dirty, draft);
        /* No cleanup on unmount on purpose. The pane unmounts on every
         * selection change, and deleting the entry there is precisely how the
         * typed sentence was lost: the canvas kept the text for a remount that
         * then found the record already gone. `dirty` going false — Submit or
         * Revert — is the one thing that clears it. */
        return undefined;
      }, [dirty, draft, props.id, props.onDirty]);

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
          onChange: (event) => setDraft(event.target.value),
          /* The phrase box inside the AI disclosure has always answered this
           * key; the box that holds the instruction answered nothing, so the
           * one field a reader actually edits still needed the mouse. Enter on
           * its own stays a newline, which an instruction needs. */
          onKeyDown: (event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          },
          'aria-keyshortcuts': 'Control+Enter Meta+Enter'
        }),
        /* Nothing at all until the box differs from the plan. This row used to
         * hold Revert and Submit permanently, both disabled, above a permanent
         * "Unsaved" label that was lying; gating only Submit left a lone dead
         * Revert floating right, which is the same furniture one button
         * narrower. An unchanged box needs no way out of a change nobody
         * made. */
        dirty
          ? h(
              'div',
              { className: 'pg-insp-edit-actions' },
              h('span', { className: 'pg-insp-hint' }, props.t('editor.unsaved')),
              h(
                'button',
                { type: 'button', className: 'pg-insp-btn', 'data-pg': 'revert', onClick: () => setDraft(current) },
                props.t('action.revert')
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'pg-insp-btn pg-insp-btn--primary',
                  'data-pg': 'submit',
                  onClick: submit,
                  'aria-keyshortcuts': 'Control+Enter Meta+Enter'
                },
                props.t('action.submit')
              )
            )
          : null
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
    /* A pane a person cannot put down keeps its width out of the canvas for as
     * long as they keep reading, and the only way out used to be pressing the
     * empty background — a pointer gesture that says nothing to anyone else.
     * One small cross, on the first row of both kinds of pane. */
    function DismissButton(props) {
      return h(
        'button',
        {
          type: 'button',
          className: 'pg-insp-dismiss',
          'data-pg': 'pane-close',
          title: props.t('action.closePane'),
          'aria-label': props.t('action.closePane'),
          onClick: props.onDismiss
        },
        '\u00d7'
      );
    }

    function NowCard(props) {
      const node = props.node;
      const t = props.t;
      const state = props.nodeState || 'pending';
      const missing = [];
      if (!node.acceptance) missing.push(t('editor.acceptance'));
      if (!Array.isArray(node.tools) || node.tools.length === 0) missing.push(t('editor.tools'));
      if (!node.note) missing.push(t('editor.note'));
      /* The boxes just below are these same facts, editable. Printing them
       * here as well put the acceptance sentence twice on one screen, fifty
       * pixels apart, and left the reader to work out whether the two agreed.
       * While the fields are open the card keeps the identity row and the way
       * out, and nothing else. */
      const keepFacts = props.detailsOpen !== true;

      return h(
        'div',
        { className: 'pg-insp-now', 'aria-label': t('editor.nowTitle') },
        h(
          'div',
          { className: 'pg-insp-now-line' },
          h('span', { className: 'pg-insp-state' }, t('nodeState.' + state)),
          h('span', { className: 'pg-insp-sub' }, t('nodeKind.' + node.kind)),
          h('span', { className: 'pg-insp-now-name', title: node.id }, node.title || node.id),
          props.onDismiss ? h(DismissButton, { t: t, onDismiss: props.onDismiss }) : null
        ),
        /* The box below shows the instruction, so this card only speaks when
         * there is none to show — otherwise the reader sees the same sentence
         * twice and has to work out whether they differ. */
        node.instruction
          ? null
          : h('div', { className: 'pg-insp-now-body pg-insp-now-text--quiet' }, t('editor.noInstruction')),
        keepFacts && node.acceptance ? h('div', { className: 'pg-insp-now-fact' }, t('editor.acceptance') + ': ' + node.acceptance) : null,
        keepFacts && node.note ? h('div', { className: 'pg-insp-now-fact' }, t('editor.note') + ': ' + node.note) : null,
        keepFacts && Array.isArray(node.tools) && node.tools.length > 0
          ? h('div', { className: 'pg-insp-now-fact' }, t('editor.tools') + ': ' + node.tools.join(', '))
          : null,
        keepFacts && missing.length > 0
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
      const showing = props.showing === true;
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
            onClick: () => props.onToggle()
          },
          h('span', null, t('editor.moreFields')),
          h('span', { className: 'pg-insp-caret', 'aria-hidden': 'true' }, showing ? '\u25be' : '\u25b8')
        ),
        showing
          ? h(
              'div',
              { className: 'pg-insp-more' },
              /* Kind was reachable only from the card's right-click menu, which
                 is not a way in for a keyboard and not a place anyone looks for
                 a property. It sits here, beside the other fields of the step,
                 and both roads call the same handler. */
              h(SelectField, {
                id: idPrefix + '-kind',
                label: t('editor.kindField'),
                value: node.kind,
                options: NODE_KINDS.map((kind) => ({
                  value: kind,
                  label: t('nodeKind.' + kind)
                })),
                onChange: (value) => {
                  if (props.onChangeKind) props.onChangeKind(node.id, value);
                }
              }),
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
      /* Owned here rather than inside `MoreFields`, because the card above has
       * to know whether the fields are open before it decides what to print. */
      const [showing, setShowing] = useState(false);

      return h(
        'div',
        { className: 'pg-insp' },
        h(NowCard, {
          node: node,
          t: t,
          nodeState: props.nodeState,
          onDismiss: props.onDismiss,
          detailsOpen: showing
        }),
        h(SubmittedField, {
          id: 'pg-node-' + node.id + '-instruction',
          label: t('editor.editInstruction'),
          value: node.instruction,
          held:
            props.drafts && props.drafts['pg-node-' + node.id + '-instruction']
              ? props.drafts['pg-node-' + node.id + '-instruction'].text
              : undefined,
          placeholder: t('editor.instructionPlaceholder'),
          t: t,
          onDirty: props.onDirty,
          onSubmit: (value) => props.onUpdateNode(node.id, { instruction: value.slice(0, 2000) })
        }),
        h(ExpandBlock, {
          t: t,
          kind: node.kind,
          title: node.title,
          onExpand: props.onExpand,
          onApply: (patch) => props.onUpdateNode(node.id, patch)
        }),
        h(MoreFields, {
          node: node,
          t: t,
          onUpdateNode: props.onUpdateNode,
          onChangeKind: props.onChangeKind,
          showing: showing,
          onToggle: () => setShowing((value) => !value)
        }),
        /* Retyping a step has rules — leaving a decision rewrites its branches —
         * and this list used to be left out because a select that wrote the
         * kind straight onto the document would bypass them. It does not write
         * the document: it calls the canvas's handler, the same one the
         * right-click menu calls, which enforces the rules for every entry
         * point. A property nobody can reach without a right-click is a property
         * that only exists for readers with a mouse.
         *
         * The sentence used to be a paragraph of its own between the
         * disclosures and this row, where it was the tallest thing in the
         * bottom third of the pane. It is the Delete row's title on the
         * canvas now, which is where Delete lives. */
        h(ConnectionsField, {
        t: t,
        wires: props.wires,
        onSelectEdge: props.onSelectEdge,
        /* The picker belongs to the list: same topic, same heading. */
        connect: {
          targets: props.connectTargets,
          canConnect: props.canConnect,
          edgeLimit: props.edgeLimit,
          onConnect: (toId) => props.onConnect(node.id, toId)
        }
      }),
      );
    }

    /**
     * What this step is already wired to.
     *
     * The pane could add a connection and never list one, so an existing wire
     * was only visible on the canvas where it is a 1.5px line -- and the pane's
     * own Connect field filed that same neighbour under "already linked", which
     * named a connection it would not show. Each row is the wire itself, so
     * pressing one selects it and the pane answers with the connection's own
     * fields, including the kind and the delete.
     */
    function ConnectionsField(props) {
      const t = props.t;
      const wires = props.wires || { from: [], to: [] };
      const from = Array.isArray(wires.from) ? wires.from : [];
      const to = Array.isArray(wires.to) ? wires.to : [];
      /* A `<label for>` needs a form control to point at, and these rows are
       * buttons: the heading is the group's name instead, and the group says
       * so. Measured with the label: `LABEL -> pg-wires` dangled, which a
       * reader sees as an unnamed list and nobody else sees at all. */
      const heading = h('span', { className: 'pg-insp-label', id: 'pg-wires' }, t('editor.connections'));
      const row = (wire, mark) =>
        h(
          'button',
          {
            key: mark + wire.id,
            type: 'button',
            className: 'pg-insp-wire',
            'data-pg': 'wire-' + wire.id,
            onClick: () => props.onSelectEdge(wire.id)
          },
          h('span', { className: 'pg-insp-wire-mark' }, mark),
          h('span', { className: 'pg-insp-wire-title' }, wire.title),
          /* The branch name is part of what the wire IS, and it is the only
           * thing that tells two option wires out of the same step apart --
           * without it two rows can carry the same name and the screen then
           * offers two controls a screen reader cannot distinguish. */
          h(
            'span',
            { className: 'pg-insp-wire-kind' },
            wire.label
              ? t('edgeKind.' + wire.kind) + ' \u00b7 ' + wire.label
              : t('edgeKind.' + wire.kind)
          )
        );
      /* One heading for one topic. The rows that show the connections already
       * there and the picker that adds one were two `.pg-insp-field` blocks with
       * two labels fifteen pixels apart, which read as two unrelated sections
       * and asked the reader to work out that the picker belonged to the list. */
      return h(
        'div',
        { className: 'pg-insp-field', role: 'group', 'aria-labelledby': 'pg-wires' },
        heading,
        from.length || to.length
          ? null
          : h('span', { className: 'pg-insp-hint' }, t('editor.noConnections')),
        from.length
          ? h(
              'div',
              { className: 'pg-insp-wires' },
              h('span', { className: 'pg-insp-wires-head' }, t('editor.comesFrom')),
              from.map((wire) => row(wire, '\u2190'))
            )
          : null,
        to.length
          ? h(
              'div',
              { className: 'pg-insp-wires' },
              h('span', { className: 'pg-insp-wires-head' }, t('editor.goesTo')),
              to.map((wire) => row(wire, '\u2192'))
            )
          : null,
        props.connect
          ? h(ConnectField, Object.assign({ key: 'connect', label: false, t: t }, props.connect))
          : null
      );
    }

    /**
     * Connect this step to another one without a drag.
     *
     * The canvas has always required a press inside a 12px port and a drag to
     * a 216px card. That is a fine gesture on a mouse and an impossible one on
     * a keyboard, and unreliable for anybody with a tremor — and it was the
     * ONLY way to make a connection, so a plan could not be finished without
     * it. The select reuses the same defaults as the drag because the canvas
     * hands in one `connect` that both call.
     */
    function ConnectField(props) {
      const t = props.t;
      const targets = Array.isArray(props.targets) ? props.targets : [];
      const [choice, setChoice] = useState('');
      const free = targets.filter((target) => !target.linked);
      /* A one-step plan has nowhere to connect to, and the ceiling sentence
       * would be a lie about a graph with no edges. Nothing to offer, nothing
       * to say. */
      if (!targets.length) return null;
      /* At the ceiling the field used to disappear, which is the same defect
       * the Add-node button had: an action becomes impossible and nothing says
       * why. The canvas already has the sentence, so the pane prints it instead
       * of going quiet. */
      if (props.canConnect === false) {
        if (props.label === false) {
          return h(
            'span',
            { className: 'pg-insp-hint' },
            t('error.PLAN_GRAPH_TOO_MANY_EDGES', { count: props.edgeLimit })
          );
        }
        return h(
          'div',
          { className: 'pg-insp-field' },
          h(Label, { id: 'pg-connect-to' }, t('editor.connectTo')),
          h('span', { className: 'pg-insp-hint' }, t('error.PLAN_GRAPH_TOO_MANY_EDGES', { count: props.edgeLimit }))
        );
      }
      /* Every other step already has an edge out of this one: a select holding
       * nothing but its placeholder and a Connect button that can never
       * enable are two controls that cannot act, which is the thing this
       * whole pass removes. Say the sentence and stop. */
      if (!free.length) {
        if (props.label === false) {
          return h('span', { className: 'pg-insp-hint' }, t('editor.allLinked'));
        }
        return h(
          'div',
          { className: 'pg-insp-field' },
          h(Label, { id: 'pg-connect-to' }, t('editor.connectTo')),
          h('span', { className: 'pg-insp-hint' }, t('editor.allLinked'))
        );
      }
      /* The section above already carries a heading, so this row introduces
       * no second one: the select is named for a reader who lands on it. */
      const labelled = props.label === false ? null : h(Label, { id: 'pg-connect-to' }, t('editor.connectTo'));
      return h(
        'div',
        props.label === false ? { className: 'pg-insp-connect-row' } : { className: 'pg-insp-field' },
        labelled,
        h(
          'div',
          { className: 'pg-insp-connect' },
          h(
            'div',
            { className: 'pg-insp-select-wrap', 'data-pg': 'connect-to-wrap' },
            h(
              'select',
              {
                id: 'pg-connect-to',
                className: 'pg-insp-select',
                'aria-label': t('editor.connectTo'),
                'data-pg': 'connect-to',
                value: choice,
                onChange: (event) => setChoice(event.target.value)
              },
              h('option', { value: '' }, t('editor.connectPick')),
              free.map((target) =>
                h('option', { key: target.id, value: target.id }, target.title)
              )
            )
          ),
          /* Gated, not disabled. Measured before: the pane painted a 65px
           * Connect button in `disabled` state from the moment a step was
           * selected, because a select starts on its placeholder. That is a
           * control that takes the width of a real one and says nothing with
           * it, which is the same defect Delete and Save had. It now appears
           * with the first target picked. */
          choice === ''
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  className: 'pg-insp-btn',
                  'data-pg': 'connect-add',
                  onClick: () => {
                    props.onConnect(choice);
                    setChoice('');
                  }
                },
                t('action.connect')
              )
        )
      );
    }

    const NODE_KINDS = ['task', 'check', 'decide', 'delegate', 'human'];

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
          /* This pane was headed "Node details" while a connection was
             selected, because the two kinds of selection share one
             component and only the node side had been named. A connection
             is not a node: it has no kind, no tools and no acceptance
             line, and the heading said otherwise. */
          h('span', { className: 'pg-insp-title' }, t('editor.edgeInspector')),
          h('span', { className: 'pg-insp-sub' }, edge.id + ' · ' + edge.from + ' → ' + edge.to),
          props.onDismiss ? h(DismissButton, { t: t, onDismiss: props.onDismiss }) : null
        ),
        h(SelectField, {
          id: idPrefix + '-kind',
          /* A wire has no "kind" a person can name. The same SelectField is
             used for a node's kind and for an edge's, so an edge was asking
             "Kind" over a menu whose values read "Always / On success / When a
             condition holds" - the question and the answers did not match.
             This label names the question the answers actually answer. */
          label: t('editor.edgeRule'),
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
                label: t('condition.checkedBy'),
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
                      label: t('condition.pathLabel'),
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
                    label: t('condition.mustHold'),
                    value: condition && typeof condition.text === 'string' ? condition.text : '',
                    onCommit: (value) =>
                      props.onUpdateEdge(edge.id, { condition: { tier: 'judged', text: value.slice(0, 280) } })
                  })
            )
          : null,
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
        /* Nothing selected is not a place to edit anything.
         *
         * The plan's own framing used to live here, and it made the form appear
         * twice: the canvas row above the toolbar shows the same two fields for
         * the whole plan, so the pane offered a second, independently editable
         * copy of the same values. One owner is the canvas row — it is the one
         * that is always visible, whether or not anything is selected. The pane
         * says how to proceed instead, which is all it has left to say. */
        return h(
          'div',
          { ref: titleRef },
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'pg-insp-empty' }, t('editor.emptySelection'))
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
              connectTargets: props.connectTargets,
              canConnect: props.canConnect,
              edgeLimit: props.edgeLimit,
              wires: props.wires,
              onSelectEdge: props.onSelectEdge,
              onConnect: props.onConnect,
              onUpdateNode: props.onUpdateNode,
              onChangeKind: props.onChangeKind,
              onDelete: props.onDelete,
              onExpand: props.onExpand,
              onDismiss: props.onDismiss,
              onDirty: props.onDirty,
              drafts: props.drafts
            })
          : h(EdgeFields, {
              key: 'edge-' + edge.id,
              edge: edge,
              t: t,
              onUpdateEdge: props.onUpdateEdge,
              onDelete: props.onDelete,
              onDismiss: props.onDismiss
            })
      );
    }

    return { NAME: 'plan-graph.inspector', CSS: CSS, Inspector: Inspector };
  }
});
