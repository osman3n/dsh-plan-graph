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

    const NODE_KINDS = ['task', 'check', 'decide', 'delegate', 'human'];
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
.pg-insp-textarea { min-height: 64px; resize: vertical; }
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
.pg-insp-state { font-size: 11px; color: var(--dsw-alias-label-secondary); }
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

    function NodeFields(props) {
      const node = props.node;
      const t = props.t;
      const idPrefix = 'pg-node-' + node.id;
      const toolsText = Array.isArray(node.tools) ? node.tools.join('\n') : '';

      /**
       * Tools: one per line. An empty box keeps whatever the node already had
       * (`null` = unrestricted, `[]` = nothing allowed); the canvas never turns
       * a restriction into an unrestricted node by accident. Authoring `[]`
       * explicitly stays a job for `plan_graph_edit`.
       */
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
        { className: 'pg-insp' },
        h(
          'div',
          { className: 'pg-insp-head' },
          h('span', { className: 'pg-insp-title' }, t('editor.inspector')),
          h('span', { className: 'pg-insp-sub' }, node.id),
          props.nodeState
            ? h('span', { className: 'pg-insp-state' }, t('nodeState.' + props.nodeState))
            : null
        ),
        h(TextField, {
          id: idPrefix + '-title',
          label: t('editor.titleField'),
          value: node.title,
          onCommit: (value) => props.onUpdateNode(node.id, { title: value.slice(0, 80) })
        }),
        h(SelectField, {
          id: idPrefix + '-kind',
          label: t('nodeKind.task').slice(0, 0) || t('editor.inspector'),
          value: node.kind,
          options: NODE_KINDS.map((kind) => ({ value: kind, label: t('nodeKind.' + kind) })),
          onChange: (value) => props.onUpdateNode(node.id, { kind: value })
        }),
        h(TextArea, {
          id: idPrefix + '-instruction',
          label: t('editor.instruction'),
          value: node.instruction,
          onCommit: (value) => props.onUpdateNode(node.id, { instruction: value.slice(0, 2000) })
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
          hint: t('editor.note'),
          onCommit: commitTools
        }),
        h(TextField, {
          id: idPrefix + '-note',
          label: t('editor.note'),
          value: node.note || '',
          onCommit: (value) => props.onUpdateNode(node.id, { note: value ? value.slice(0, 400) : null })
        }),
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
        return h('div', { className: 'pg-insp-empty', ref: titleRef }, t('editor.emptySelection'));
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
              onDelete: props.onDelete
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
