#!/usr/bin/env node
/**
 * Click-through: operates every control in a real browser and says which ones
 * did nothing.
 *
 * `scripts/demo.mjs` photographs the product. A photograph proves what it looks
 * like; it proves nothing about whether a button WORKS — a button whose handler
 * was never wired, or wired to the wrong callback, paints exactly like one that
 * works. So this file drives the real chunks in real headless Chrome with real
 * mouse and key events, and then asks two questions after each press:
 *
 *   1. did the DOM change the way the control says it should?
 *   2. did the call reach the host? (`window.__DEMO_CALLS__` records every
 *      callback the Canvas fires — see `.demo/harness.js`.)
 *
 * Question 2 matters because several controls exist only to hand something to
 * the host, and a repaint would otherwise look identical to a successful save.
 *
 * Every check starts from a fresh page load, because a check that inherits the
 * previous one's edits cannot tell "this button worked" from "something earlier
 * left the document in this state".
 *
 * Run: node scripts/clickthrough.mjs [--only=toolbar] [--keep]
 */
import { writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  ORIGIN,
  SHOTS,
  green,
  red,
  dim,
  bold,
  launchChrome,
  openPage,
  startServer,
  copySources,
  waitForBoot,
  requestProblems
} from './lib/browser.mjs'

const VIEWPORT = { width: 1280, height: 800 }

/* ------------------------------------------------------------------ */
/* checks                                                             */
/* ------------------------------------------------------------------ */

const CHECKS = []

/** Register one check. `run(ctx)` throws a message on failure. */
function check(group, name, run) {
  CHECKS.push({ group, name, run })
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function assertEqual(actual, expected, what) {
  if (actual !== expected) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

/* ------------------------------------------------------------------ */
/* page helpers                                                       */
/* ------------------------------------------------------------------ */

function makeContext(cdp) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    })
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails
      throw new Error('page error: ' + (detail.exception ? detail.exception.description : detail.text))
    }
    return result.result.value
  }

  async function open(query, settleMs = 320) {
    await cdp.send('Page.navigate', { url: `${ORIGIN}/index.html?${query}` })
    await waitForBoot(cdp, query)
    await sleep(settleMs)
  }

  /**
   * Resize the window the page is being drawn in.
   *
   * A window size is not a stylesheet, so it cannot be read out of the source:
   * the only way to know whether a 1280px window can see a seven-card plan is
   * to make a 1280px window and look. Every width is restored to the suite's
   * own by the caller, because a check that leaves the window at 390px would
   * quietly reshape every check after it.
   */
  async function resize(width, height) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false
    })
    /* The fit re-runs off a ResizeObserver, which fires after the frame the
     * resize lands in; without this pause the measurement is of the old
     * layout. */
    await sleep(260)
  }

  async function box(selector) {
    const rect = await evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    })()`)
    return rect
  }

  async function centre(selector) {
    const rect = await box(selector)
    if (!rect) throw new Error(`no visible element for ${selector}`)
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }

  async function mouse(type, x, y, extra = {}) {
    await cdp.send(
      'Input.dispatchMouseEvent',
      Object.assign({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, extra)
    )
  }

  /**
   * Double-click at a point.
   *
   * Two presses with `clickCount` 1 then 2, which is what a browser sends: the
   * `dblclick` event only fires when the second press reports a count of two,
   * and a synthetic pair both marked 1 produces two `click`s and no `dblclick`
   * at all.
   */
  async function doubleClickAt(x, y) {
    await mouse('mousePressed', x, y, { buttons: 1, clickCount: 1 })
    await mouse('mouseReleased', x, y, { buttons: 0, clickCount: 1 })
    await sleep(30)
    await mouse('mousePressed', x, y, { buttons: 1, clickCount: 2 })
    await mouse('mouseReleased', x, y, { buttons: 0, clickCount: 2 })
    await sleep(140)
  }

  async function clickAt(x, y, button = 'left') {
    const buttons = button === 'right' ? 2 : button === 'middle' ? 4 : 1
    await mouse('mousePressed', x, y, { button, buttons, clickCount: 1 })
    await sleep(16)
    await mouse('mouseReleased', x, y, { button, buttons: 0, clickCount: 1 })
    await sleep(90)
  }

  async function click(selector, button = 'left') {
    const point = await centre(selector)
    await clickAt(point.x, point.y, button)
  }

  /** Press at `from`, move through to `to`, release. Real drag, real pointer events. */
  async function drag(from, to, steps = 8) {
    await mouse('mousePressed', from.x, from.y, { buttons: 1, clickCount: 1 })
    await sleep(16)
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      await mouse('mouseMoved', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, {
        buttons: 1
      })
      await sleep(12)
    }
    await mouse('mouseReleased', to.x, to.y, { buttons: 0, clickCount: 1 })
    await sleep(110)
  }

  const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 }

  async function key(name, options = {}) {
    const modifiers = Object.keys(MODIFIERS).reduce(
      (total, part) => (options[part] ? total | MODIFIERS[part] : total),
      0
    )
    const base = { modifiers, key: name, code: name, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0 }
    if (name.length === 1 && /[a-z0-9]/i.test(name)) {
      base.code = /[a-z]/i.test(name) ? 'Key' + name.toUpperCase() : 'Digit' + name
      base.windowsVirtualKeyCode = name.toUpperCase().charCodeAt(0)
      base.nativeVirtualKeyCode = base.windowsVirtualKeyCode
      if (modifiers === 0) base.text = name
    } else if (name === 'Tab') {
      base.windowsVirtualKeyCode = 9
      base.code = 'Tab'
    } else if (name === 'Enter') {
      base.windowsVirtualKeyCode = 13
      base.code = 'Enter'
      base.text = '\r'
    } else if (name === 'Escape') {
      base.windowsVirtualKeyCode = 27
      base.code = 'Escape'
    } else if (name === 'Backspace') {
      base.windowsVirtualKeyCode = 8
      base.code = 'Backspace'
    } else if (name === 'Delete') {
      base.windowsVirtualKeyCode = 46
      base.code = 'Delete'
    } else if (name === 'ArrowLeft') {
      base.windowsVirtualKeyCode = 37
      base.code = 'ArrowLeft'
    } else if (name === 'ArrowUp') {
      base.windowsVirtualKeyCode = 38
      base.code = 'ArrowUp'
    } else if (name === 'ArrowRight') {
      base.windowsVirtualKeyCode = 39
      base.code = 'ArrowRight'
    } else if (name === 'ArrowDown') {
      base.windowsVirtualKeyCode = 40
      base.code = 'ArrowDown'
    } else if (name === '+' || name === '=') {
      base.key = '+'
      base.code = 'Equal'
      base.windowsVirtualKeyCode = 187
      base.text = '+'
    } else if (name === '-') {
      base.code = 'Minus'
      base.windowsVirtualKeyCode = 189
      base.text = '-'
    } else if (name === '0') {
      base.code = 'Digit0'
      base.windowsVirtualKeyCode = 48
      base.text = '0'
    } else if (name === 'F10') {
      base.windowsVirtualKeyCode = 121
      base.code = 'F10'
    } else if (name === 'ContextMenu') {
      base.windowsVirtualKeyCode = 93
      base.code = 'ContextMenu'
    }
    await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: base.text ? 'keyDown' : 'rawKeyDown' }, base))
    await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base, { text: undefined }))
    await sleep(110)
  }

  /**
   * Set a React-controlled field the way a keystroke would.
   *
   * Assigning `.value` directly is invisible to React, which tracks the last
   * value it wrote; the native setter plus a real `input` event is what a
   * person's typing produces, so this exercises the component's own onChange.
   */
  /** Put the caret somewhere without pressing anything, the way clicking a
   *  panel does. Used where the point is what happens NEXT, not how it got
   *  there. */
  async function focus(selector) {
    await evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'missing';
      el.focus();
      return 'ok';
    })()`)
    await sleep(60)
  }

  async function fill(selector, text) {
    const outcome = await evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'missing';
      /* Focus first. A useDraft field commits on BLUR, and blur() on an
       * element that never had focus does not fire a blur event - so without
       * this the value lands in the box and never reaches the document. */
      el.focus();
      var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`)
    if (outcome !== 'ok') throw new Error(`no field for ${selector}`)
    await sleep(90)
  }

  /** Set a field then blur it, which is when `useDraft` fields commit. */
  async function fillAndBlur(selector, text) {
    await fill(selector, text)
    await evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      if (el) el.blur();
    })()`)
    await sleep(150)
  }

  const value = (selector) =>
    evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      return el ? el.value : null;
    })()`)

  const attribute = (selector, name) =>
    evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      return el ? el.getAttribute(${JSON.stringify(name)}) : null;
    })()`)

  const text = (selector) =>
    evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      return el ? el.textContent.trim() : null;
    })()`)

  const count = (selector) =>
    evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)

  const calls = () => evaluate('window.__DEMO_CALLS__.map(function (c) { return c.name })')

  const display = (selector) =>
    evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      return el ? getComputedStyle(el).display : 'missing';
    })()`)

  /**
   * Every run of text the editor paints, with its measured contrast.
   *
   * A stylesheet cannot be checked for contrast by reading it: what matters is
   * the colour after inheritance, after the state class, and against the
   * background actually behind it, which for a canvas card is whatever opaque
   * ancestor happens to be painted. So this walks the live DOM, resolves each
   * element's own background by climbing, and computes the WCAG ratio the
   * browser would report. Returns the rows sorted worst-first.
   *
   * The floor follows WCAG AA: 4.5:1 for body text, 3:1 for large text, where
   * large means 24px, or 18.66px bold. Everything this editor paints is 9-13px,
   * so in practice every row is held to 4.5:1 and the large-text branch only
   * exists so a future heading is not held to a rule that does not apply.
   */
  const contrast = (root) =>
    evaluate(`(function(){
      /* Every syntax the browser can hand back for a colour this editor uses.
       * It understood only rgb()/rgba(), which is what a plain token resolves
       * to -- but color-mix() resolves to color(srgb r g b) with channels in
       * 0..1, and the whole dim-text scale in this stylesheet is a color-mix.
       * Those runs came back as null and the check skipped them, so a third of
       * the screen was unmeasured by the guard that exists to measure it. A
       * colour that cannot be parsed is a failure now, not a skip. */
      function parseColour(c){
        c = (c || '').trim();
        if (!c) return null;
        var m = /^color\\(\\s*srgb\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)/i.exec(c);
        if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255];
        m = /^rgba?\\(\\s*([-\\d.]+)[,\\s]+([-\\d.]+)[,\\s]+([-\\d.]+)/i.exec(c);
        if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
        m = /^#([0-9a-f]{6})$/i.exec(c);
        if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
        return null;
      }
      function alphaOf(c){
        c = c || '';
        var m = /\\/\\s*([\\d.]+)\\s*\\)/.exec(c);
        if (m) return Number(m[1]);
        m = /^rgba\\([^)]*,\\s*([\\d.]+)\\s*\\)/i.exec(c);
        if (m) return Number(m[1]);
        return 1;
      }
      function lum(c){
        var parts = parseColour(c);
        if (!parts) return null;
        var f = function (v) { var s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(parts[0]) + 0.7152 * f(parts[1]) + 0.0722 * f(parts[2]);
      }
      /* The nearest ancestor that actually paints something opaque. A
       * translucent layer reports its own colour, so it is skipped rather than
       * composited: every surface here sits on an opaque one, and compositing
       * would need the full stack to stay honest. */
      function bgOf(el){
        var n = el;
        while (n && n !== document.documentElement) {
          var c = getComputedStyle(n).backgroundColor;
          if (parseColour(c) && alphaOf(c) > 0.5) return c;
          n = n.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
      }
      function ratio(fg, bg){
        var a = lum(fg), b = lum(bg);
        if (a === null || b === null) return null;
        var hi = a > b ? a : b, lo = a > b ? b : a;
        return (hi + 0.05) / (lo + 0.05);
      }
      var rows = [];
      var seen = {};
      var scope = document.querySelector(${JSON.stringify(root)});
      if (!scope) return rows;
      var all = scope.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        /* only elements that paint text of their own, not wrappers */
        var own = false;
        for (var k = 0; k < el.childNodes.length; k++) {
          var node = el.childNodes[k];
          if (node.nodeType === 3 && node.textContent.trim()) { own = true; break; }
        }
        if (!own) continue;
        var cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        var box = el.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) continue;
        var cls = (el.className && typeof el.className === 'string')
          ? '.' + el.className.trim().split(/\\s+/).join('.')
          : el.tagName.toLowerCase();
        var size = parseFloat(cs.fontSize);
        var bold = Number(cs.fontWeight) >= 700;
        var large = size >= 24 || (bold && size >= 18.66);
        var cr = ratio(cs.color, bgOf(el));
        var key = cls + '|' + cs.color + '|' + cs.fontSize;
        if (seen[key]) continue;
        seen[key] = 1;
        rows.push({
          sel: cls,
          colour: cs.color,
          size: size,
          ratio: cr === null ? null : Math.round(cr * 100) / 100,
          floor: large ? 3 : 4.5,
          unreadable: cr === null,
          sample: el.textContent.trim().slice(0, 20)
        });
      }
      rows.sort(function (a, b) {
        var x = a.ratio === null ? 99 : a.ratio;
        var y = b.ratio === null ? 99 : b.ratio;
        return x - y;
      });
      return rows;
    })()`)

  /**
   * Every control the page offers, with its measured box, and the ones that are
   * too small or too close to a neighbour.
   *
   * WCAG 2.2 SC 2.5.8 asks for a 24x24 CSS px target, and it lets a smaller one
   * through only when a 24px circle centred on it reaches no other target's
   * circle. Both halves of that rule have to be measured: the two legend icons
   * were 16px squares six pixels apart, so they failed the size rule and the
   * exemption it fails into at the same time. A stylesheet cannot be read for
   * this either -- padding, gap and flex shrink all move the answer -- so the
   * numbers come from the live layout.
   */
  const targets = (root) =>
    evaluate(`(function(){
      var scope = document.querySelector(${JSON.stringify(root)});
      if (!scope) return { total: 0, undersized: [], tooClose: [] };
      var all = Array.prototype.slice.call(
        /* Text boxes, textareas, selects, links and menu items are all targets
         * a person has to hit. The list used to name only buttons and two input
         * types, so the pane's textarea and step picker were never measured. */
        scope.querySelectorAll('button, a[href], select, textarea, [role="menuitem"], input:not([type="hidden"])')
      );
      var boxes = [];
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        var r = el.getBoundingClientRect();
        /* A control that is not painted is not a target, and a disabled one
         * cannot be clicked at all: neither belongs in the measurement. */
        if (r.width < 1 && r.height < 1) continue;
        if (el.disabled) continue;
        var cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        boxes.push({
          hook: el.getAttribute('data-pg') || el.tagName.toLowerCase(),
          w: Math.round(r.width),
          h: Math.round(r.height),
          cx: r.x + r.width / 2,
          cy: r.y + r.height / 2,
          small: r.width < 24 || r.height < 24
        });
      }
      var undersized = [];
      var tooClose = [];
      for (var a = 0; a < boxes.length; a++) {
        if (boxes[a].small) undersized.push(boxes[a].hook + ' ' + boxes[a].w + 'x' + boxes[a].h);
      }
      /* Only a small target can fail on spacing: a 24px one is already
       * compliant however many neighbours crowd it. */
      for (var p = 0; p < boxes.length; p++) {
        if (!boxes[p].small) continue;
        for (var q = 0; q < boxes.length; q++) {
          if (p === q) continue;
          var dx = boxes[p].cx - boxes[q].cx;
          var dy = boxes[p].cy - boxes[q].cy;
          var dist = Math.round(Math.sqrt(dx * dx + dy * dy));
          if (dist < 24) {
            tooClose.push(boxes[p].hook + ' reaches ' + boxes[q].hook + ' at ' + dist + 'px');
          }
        }
      }
      return { total: boxes.length, undersized: undersized, tooClose: tooClose };
    })()`)

  /**
   * The colours the page is actually painted with, so a check can say which
   * palette it measured instead of trusting a flag.
   */
  const palette = () =>
    evaluate(`(function(){
      var root = getComputedStyle(document.documentElement);
      var body = getComputedStyle(document.body);
      return {
        dark: document.body.hasAttribute('data-ds-dark-theme'),
        background: body.backgroundColor,
        label: root.getPropertyValue('--dsw-alias-label-primary').trim()
      };
    })()`)

  const lastCall = (name) =>
    evaluate(`(function(){
      var list = window.__DEMO_CALLS__.filter(function (c) { return c.name === ${JSON.stringify(name)} });
      return list.length ? list[list.length - 1].payload : null;
    })()`)

  const clearCalls = () => evaluate('window.__DEMO_CALLS__.length = 0')

  /* The entry route records a second way: `client.js` reaches its host through
   * the mounted gateway, not through props, so a click there never lands in
   * `__DEMO_CALLS__`. Both lists are read here so a check can name whichever
   * channel the control it pressed actually uses. */
  const hostMethods = () =>
    evaluate('(window.__DEMO_HOST_CALLS__ || []).map(function (c) { return c.method })')

  const lastHostCall = (method) =>
    evaluate(`(function(){
      var list = (window.__DEMO_HOST_CALLS__ || []).filter(function (c) { return c.method === ${JSON.stringify(method)} });
      return list.length ? list[list.length - 1].payload : null;
    })()`)

  const clearHostCalls = () => evaluate('(window.__DEMO_HOST_CALLS__ || []).length = 0')

  /** Wait until a host method has been recorded, or fail saying it never was. */
  async function waitForHost(method, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const list = await hostMethods()
      if (list.indexOf(method) >= 0) return
      await sleep(60)
    }
    throw new Error(`the host never received "${method}" (received: ${(await hostMethods()).join(', ') || 'nothing'})`)
  }

  const transform = (selector) =>
    evaluate(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      return el ? getComputedStyle(el).transform : null;
    })()`)

  /** A point on the canvas background with no card, legend or menu under it. */
  async function emptyPoint() {
    const point = await evaluate(`(function(){
      var view = document.querySelector('.pg-viewport');
      if (!view) return null;
      var r = view.getBoundingClientRect();
      for (var y = r.top + 30; y < r.bottom - 30; y += 24) {
        for (var x = r.left + 30; x < r.right - 30; x += 24) {
          var el = document.elementFromPoint(x, y);
          if (!el) continue;
          /* The overflow menu and the toolbar float over the canvas and are
           * still inside the viewport, so a point under either of them is not
           * an empty point at all -- a check that wanted "somewhere else" would
           * be pressing the menu it meant to dismiss. Deliberately spelled
           * without backticks: this whole block is inside a template literal,
           * and a backtick here ends the string early. */
          if (el.closest('.pg-node') || el.closest('.pg-legend') || el.closest('.pg-ctx')) continue;
          if (el.closest('.pg-menu') || el.closest('.pg-toolbar') || el.closest('.pg-banner')) continue;
          if (!el.closest('.pg-viewport')) continue;
          return { x: x, y: y };
        }
      }
      return null;
    })()`)
    if (!point) throw new Error('no empty canvas point found')
    return point
  }

  /** Centre of a node card, in viewport pixels. */
  async function nodePoint(id) {
    return centre(`.pg-node[data-node-id="${id}"]`)
  }

  const nodeIds = () =>
    evaluate(
      'Array.prototype.map.call(document.querySelectorAll(".pg-node"), function (el) { return el.getAttribute("data-node-id") })'
    )

  const selectedIds = () =>
    evaluate(
      'Array.prototype.map.call(document.querySelectorAll(\'.pg-node[aria-selected="true"]\'), function (el) { return el.getAttribute("data-node-id") })'
    )

  /**
   * The id of whatever the caret is on, step or connection.
   *
   * `selectedIds` answers a narrower question — which steps are selected — and
   * the arrow ring now holds both kinds, so a check about "the selected thing"
   * cannot use it without silently meaning something else.
   */
  const selectionId = () =>
    evaluate(
      'document.querySelector(\'.pg-root\').getAttribute("aria-activedescendant")'
    )

  /** Open the overflow menu the way a person does, and wait for it. */
  async function openMenu() {
    await click('[data-pg="more"]')
    const open = await evaluate(
      'document.querySelector(\'[data-pg="more"]\').getAttribute("aria-expanded") === "true"'
    )
    if (!open) throw new Error('the overflow menu did not open')
  }

  /** The goal row is an edit, not a band: at rest the canvas paints no row, so
   *  every check that needs the two fields asks for them the way a person
   *  does, through the overflow menu. */
  async function openGoal() {
    await openMenu()
    await click('[data-pg="goal-edit"]')
    await sleep(160)
  }

  /** Which menu item holds the caret, by its data-pg name, or 'none'. */
  async function focusedItem() {
    return evaluate(
      "(function(){var a=document.activeElement;if(!a||!a.closest('.pg-menu'))return 'none';return a.getAttribute('data-pg')||a.tagName.toLowerCase()})()"
    )
  }

  /* What a screen reader is actually told. The ARIA attributes in the DOM are
   * a claim; the accessibility tree is what the claim turns into, and the two
   * can disagree — measured on this canvas, an `aria-activedescendant` naming a
   * card Chrome did not treat as an option was dropped from the tree without a
   * word. So the check reads the tree.
   *
   * The relation is reported as relatedNodes, not as a value: Chrome resolves
   * the id, and looking for a string named `activedescendant` finds
   * `activedescendant=undefined` and reports a working widget as broken. */
  async function axActive() {
    await cdp.send('Accessibility.enable')
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.pg-root' })
    const { node } = await cdp.send('DOM.describeNode', { nodeId })
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const byBackend = new Map(nodes.map((entry) => [entry.backendDOMNodeId, entry]))
    const group = nodes.find((entry) => entry.backendDOMNodeId === node.backendNodeId)
    if (!group) return { present: false, name: null, role: null, focused: false, list: null }
    const focused = (group.properties || []).some((prop) => prop.name === 'focused' && prop.value.value === true)
    const edge = (group.properties || []).find((prop) => prop.name === 'activedescendant')
    const related = (edge && edge.value.relatedNodes) || []
    const target = related.length ? byBackend.get(related[0].backendDOMNodeId) : null
    /* The list those options belong to, which is the other half of the
       announcement: a reader lands on the group, hears the current step, and
       then asks what list it is in. Measured without a name, Chrome reported
       `listbox name=""`, so that question had no answer. */
    const list = nodes.find((entry) => entry.role && entry.role.value === 'listbox')
    return {
      present: Boolean(target),
      name: target && target.name ? target.name.value : null,
      role: target && target.role ? target.role.value : null,
      focused,
      list: list ? { name: list.name ? list.name.value : '', options: nodes.filter((entry) => entry.role && entry.role.value === 'option').length } : null
    }
  }

  return {
    sleep,
    evaluate,
    axActive,
    open,
    resize,
    box,
    centre,
    click,
    clickAt,
    doubleClickAt,
    display,
    contrast,
    targets,
    palette,
    drag,
    key,
    focus,
    fill,
    fillAndBlur,
    value,
    attribute,
    text,
    count,
    calls,
    lastCall,
    clearCalls,
    hostMethods,
    lastHostCall,
    clearHostCalls,
    waitForHost,
    transform,
    emptyPoint,
    focusedItem,
    nodePoint,
    nodeIds,
    selectedIds,
    selectionId,
    openMenu,
    openGoal
  }
}

/* ------------------------------------------------------------------ */
/* 1. the toolbar                                                     */
/* ------------------------------------------------------------------ */

check('toolbar', 'a new step is not named after the kind it already shows', async (ctx) => {
  /* The card carries its kind as a chip and its id is derived from its name, so
   * a name equal to the kind printed the same word twice on one card and made
   * every fresh step read like a copy of the last one. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="add-node"]')
  const named = await ctx.evaluate(`(function(){
    var card = document.querySelector('.pg-node[aria-selected="true"]');
    if (!card) return null;
    var kind = card.querySelector('.pg-node-kind');
    var title = card.querySelector('.pg-node-title');
    return {
      id: card.getAttribute('data-node-id'),
      kind: kind ? kind.textContent.trim() : '',
      title: title ? title.textContent.trim() : ''
    };
  })()`)
  assert(named && named.kind, 'the new step shows no kind at all')
  assert(named.title, 'the new step has no name at all')
  assert(named.title !== named.kind, `the new step is named "${named.title}", which is already the chip beside it`)
  assert(named.title !== named.id, `the new step is named after its own id ("${named.id}")`)
})

check('toolbar', 'Add step puts one step on the canvas and selects it', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  const after = await ctx.count('.pg-node')
  assertEqual(after, before + 1, 'node count after Add node')
  const selected = await ctx.selectedIds()
  assertEqual(selected.length, 1, 'exactly one step is selected after Add node')
  assert((await ctx.text('.pg-insp-title')) !== null || (await ctx.count('.pg-side .pg-insp')) === 1,
    'the new step did not open in the inspector')

  /* A step nobody can see is a step nobody can edit. The old rule nudged each
   * new card by 28px per existing node, so the sixth landed on the first —
   * measured, four presses put three cards on top of one another. Overlap in
   * the DOM is the honest measure: the cards are absolutely positioned, so a
   * collision is exactly what `getBoundingClientRect` says it is. */
  for (let extra = 0; extra < 3; extra += 1) {
    await ctx.click('[data-pg="add-node"]')
    await ctx.sleep(160)
  }
  const overlaps = await ctx.evaluate(`(function(){
    var nodes = Array.prototype.slice.call(document.querySelectorAll('.pg-world > .pg-node'));
    var boxes = nodes.map(function(node){ return node.getBoundingClientRect(); });
    var hits = 0;
    for (var i = 0; i < boxes.length; i += 1) {
      for (var j = i + 1; j < boxes.length; j += 1) {
        var ox = Math.min(boxes[i].right, boxes[j].right) - Math.max(boxes[i].left, boxes[j].left);
        var oy = Math.min(boxes[i].bottom, boxes[j].bottom) - Math.max(boxes[i].top, boxes[j].top);
        if (ox > 4 && oy > 4) hits += 1;
      }
    }
    return hits;
  })()`)
  assertEqual(overlaps, 0, 'new steps were drawn on top of existing ones')
})

check('toolbar', 'Delete removes the selected step and its edges', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.click('.pg-node[data-node-id="stage"]')
  assert((await ctx.selectedIds()).indexOf('stage') >= 0, 'clicking a step did not select it')
  await ctx.click('[data-pg="more"]')
  await ctx.click('[data-pg="delete"]')
  const after = await ctx.count('.pg-node')
  assertEqual(after, before - 1, 'node count after Delete')
  assertEqual(await ctx.count('.pg-node[data-node-id="stage"]'), 0, 'the deleted step is gone')
})

check('toolbar', 'Delete lives in the menu, and only once there is a step', async (ctx) => {
  /* It left the bar because of what its arrival did there: the button was
   * gated on a selection, the group it joined is anchored to the right edge,
   * and measured at 1280 selecting a step moved Add step from x=1099 to 1039
   * while Delete landed in the pixels Add step had just held. The bar keeps
   * its geometry now, and the verb is a row of text that says what it removes. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="more"]')
  assertEqual(await ctx.count('[data-pg="delete"]'), 0, 'Delete was offered with nothing selected')
  await ctx.key('Escape')
  await ctx.click('.pg-node[data-node-id="stage"]')
  await ctx.click('[data-pg="more"]')
  assertEqual(await ctx.count('[data-pg="delete"]'), 1, 'Delete did not appear after selecting a step')
  const label = await ctx.evaluate(
    '(function(){var e=document.querySelector(\'[data-pg="delete"]\');return e?e.textContent.trim():(null)})()'
  )
  assert(/delete/i.test(String(label)), `the row does not name what it does: ${JSON.stringify(label)}`)
})

check('canvas', 'the empty canvas offers the one step a person can take', async (ctx) => {
  /* A plan reaches zero steps by deleting its last one, and the empty note
   * used to point at a button at the far end of the bar. The button sits in the
   * middle of the canvas now, where the person is already looking. */
  await ctx.open('view=canvas&graph=blank&layout=raw')
  assertEqual(await ctx.count('.pg-empty'), 0, 'a plan with a step painted the empty note')
  await ctx.click('.pg-node[data-node-id="start"]')
  await ctx.click('[data-pg="more"]')
  await ctx.click('[data-pg="delete"]')
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pg-node'), 0, 'the last step did not go')
  /* The empty note offers `Add step` in the middle of the canvas, and the bar
   * used to offer it again 400px above: the plan with nothing on it showed the
   * same button twice. The bar keeps its copy from the first step on. */
  assertEqual(await ctx.count('[data-pg="add-node"]'), 0, 'the empty plan repeated Add step in the bar')
  assertEqual(await ctx.count('.pg-empty'), 1, 'the empty canvas says nothing')
  const text = await ctx.evaluate(`document.querySelector('.pg-empty').innerText`)
  assert(String(text).indexOf('no steps yet') >= 0,
    `the note does not say the plan is empty: ${JSON.stringify(String(text))}`)
  assertEqual(await ctx.count('[data-pg="empty-add"]'), 1, 'the empty canvas offers no button')
  /* Reachable without a mouse. On an empty plan the button is the seventh stop
   * of the ring, after the framing fields and the bar, so a lap of ten Tabs has
   * to pass through it. */
  await ctx.evaluate(`document.querySelector('.pg-root').focus()`)
  const ring = []
  for (let i = 0; i < 10; i += 1) {
    await ctx.key('Tab')
    ring.push(await ctx.evaluate(`(document.activeElement && document.activeElement.getAttribute('data-pg')) || document.activeElement.tagName`))
  }
  assert(ring.indexOf('empty-add') >= 0, `the button is not in the tab ring: ${JSON.stringify(ring)}`)
  await ctx.click('[data-pg="empty-add"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-empty'), 0, 'the button left the note on screen')
  assertEqual(await ctx.count('.pg-node'), 1, 'the button did not put a step on the canvas')
  assertEqual(await ctx.count('[data-pg="add-node"]'), 1, 'the bar lost Add step once a step existed')
  /* And the step it made is a real step, not a node-shaped div: Save runs the
   * validator over it and the refusal names what the step is missing. */
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(400)
  const banner = await ctx.text('.pg-banner')
  assert(/needs an instruction/.test(String(banner)),
    `Save said nothing about the step the button made: ${JSON.stringify(String(banner))}`)
})

check('toolbar', 'the row does not rearrange itself when a step is selected', async (ctx) => {
  /* Measured before this: the create group is anchored to the right edge, so
   * every control that appears inside it pushes the ones before it left.
   * Selecting a step moved Add step from x=1099 to 1039 and Delete took the
   * pixels Add step had just vacated -- the same press, aimed twice, the
   * second time destructively. Nothing in the row may move for a selection. */
  const at = (sel) =>
    ctx.evaluate(
      `(function(){var e=document.querySelector('${sel}');if(!e)return null;var b=e.getBoundingClientRect();return Math.round(b.left)+','+Math.round(b.top)+','+Math.round(b.width)})()`
    )
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const addBefore = await at('[data-pg="add-node"]')
  const moreBefore = await at('[data-pg="more"]')
  const fitBefore = await at('[data-pg="refresh"]')
  await ctx.click('.pg-node[data-node-id="stage"]')
  await ctx.sleep(240)
  const addAfter = await at('[data-pg="add-node"]')
  const moreAfter = await at('[data-pg="more"]')
  const fitAfter = await at('[data-pg="refresh"]')
  assertEqual(addAfter, addBefore, `Add step moved when a step was selected (${addBefore} -> ${addAfter})`)
  assertEqual(moreAfter, moreBefore, `the menu button moved (${moreBefore} -> ${moreAfter})`)
  assertEqual(fitAfter, fitBefore, `Refresh moved (${fitBefore} -> ${fitAfter})`)
})

check('toolbar', 'the view actions are one cluster and the decisions are another', async (ctx) => {
  /* Refresh used to be the last child of the end group, so a control that only
   * re-reads the plan sat past Approve in the cluster that decides the plan's
   * fate: measured at 1280 it was the rightmost thing on the row, at x=1243,
   * 71px beyond the primary. Grouping is not decoration -- a person reads a
   * cluster as a sentence, and "Approve, Refresh" is a sentence about what
   * happens to the plan. */
  const groups = () =>
    ctx.evaluate(
      `(function(){
        var read = function (node) {
          if (!node) return [];
          return Array.prototype.map
            .call(node.children, function (child) { return child.getAttribute('data-pg') || ''; })
            .filter(Boolean);
        };
        return JSON.stringify({
          view: read(document.querySelector('.pg-group:not(.pg-group--end)')),
          end: read(document.querySelector('.pg-group--end'))
        });
      })()`
    )
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const clean = JSON.parse(await groups())
  assertEqual(clean.view.join(','), 'add-node,more,refresh', `the view cluster is ${clean.view.join(',')}`)
  assert(clean.end.indexOf('refresh') < 0, 'Refresh is back in the decision cluster')
  assertEqual(clean.end.length, 0, `the decision cluster holds ${clean.end.join(',')} with nothing to decide`)
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(240)
  const dirty = JSON.parse(await groups())
  assert(dirty.end.indexOf('save') >= 0, `Save is not in the decision cluster: ${dirty.end.join(',')}`)
  assert(dirty.view.indexOf('save') < 0, 'Save moved into the view cluster')
  assert(dirty.end.indexOf('add-node') < 0, 'the view actions leaked into the decision cluster')
})

check('toolbar', 'Fit to view brings the graph back after zooming away', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const fitted = await ctx.transform('.pg-world')
  await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport');
    var r = view.getBoundingClientRect();
    return null;
  })()`)
  await ctx.click('[data-pg="more"]')
  await ctx.click('[data-pg="zoom-in"]')
  await ctx.click('[data-pg="zoom-in"]')
  const zoomed = await ctx.transform('.pg-world')
  assert(zoomed !== fitted, 'two zoom-ins did not change the view')
  await ctx.click('[data-pg="fit"]')
  const back = await ctx.transform('.pg-world')
  assertEqual(back, fitted, 'view transform after Fit to view')
})

check('toolbar', 'the overflow menu reports its own state, and Escape closes it', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openMenu()
  assertEqual(await ctx.count('.pg-menu'), 1, 'menu items visible while open')
  await ctx.key('Escape')
  assertEqual(await ctx.count('.pg-menu'), 0, 'menu items after Escape')
  const expanded = await ctx.evaluate(
    'document.querySelector(\'[data-pg="more"]\').getAttribute("aria-expanded")'
  )
  assertEqual(expanded, 'false', 'aria-expanded after Escape')
})

check('toolbar', 'Undo takes back an added step', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'step was not added')
  await ctx.openMenu()
  await ctx.click('[data-pg="undo"]')
  assertEqual(await ctx.count('.pg-node'), before, 'node count after Undo')
})

check('toolbar', 'Redo puts the step back', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  await ctx.openMenu()
  await ctx.click('[data-pg="undo"]')
  assertEqual(await ctx.count('.pg-node'), before, 'Undo did not take the step back')
  await ctx.openMenu()
  await ctx.click('[data-pg="redo"]')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'node count after Redo')
})

check('toolbar', 'Auto-layout tidies a step that was dragged away', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const start = await ctx.nodePoint('stage')
  await ctx.drag(start, { x: start.x + 180, y: start.y + 150 })
  const moved = await ctx.box('.pg-node[data-node-id="stage"]')
  assert(Math.abs(moved.x - (start.x - 108)) > 40 || Math.abs(moved.y - (start.y - 52)) > 40,
    'the drag did not move the step')
  await ctx.openMenu()
  await ctx.click('[data-pg="auto-layout"]')
  await ctx.sleep(220)
  const tidy = await ctx.box('.pg-node[data-node-id="stage"]')
  assert(Math.abs(tidy.x - moved.x) > 8 || Math.abs(tidy.y - moved.y) > 8,
    'auto-layout left the dragged step exactly where the drag left it')
})

check('toolbar', 'the zoom readout follows the zoom buttons', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openMenu()
  const before = await ctx.text('.pg-menu-zoom')
  /* A zoom step deliberately leaves the menu open so a person can click it
   * twice; clicking `more` again would TOGGLE it shut and read null. */
  await ctx.click('[data-pg="zoom-in"]')
  await ctx.sleep(120)
  const after = await ctx.text('.pg-menu-zoom')
  assert(/^\d+%$/.test(after || ''), `zoom readout is not a percentage: ${after}`)
  assert(parseInt(after, 10) > parseInt(before, 10), `zoom readout did not go up: ${before} then ${after}`)
})

check('toolbar', 'Zoom out lowers the readout', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openMenu()
  const before = await ctx.text('.pg-menu-zoom')
  await ctx.click('[data-pg="zoom-out"]')
  await ctx.sleep(120)
  const after = await ctx.text('.pg-menu-zoom')
  assert(parseInt(after, 10) < parseInt(before, 10), `zoom readout did not go down: ${before} then ${after}`)
})

check('toolbar', 'Save refuses an unfinished step, says why, and points at it', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="add-node"]')
  /* A step starts with no instruction, which the protocol forbids. Save must
   * stop at the door rather than hand the host a graph it will reject. */
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(200)
  const banner = await ctx.text('.pg-banner')
  assert(banner && /The plan has 2 problems\. Fix them, then save or approve it\./.test(banner) && !/\(s\)/.test(banner), `no refusal banner, or it still spells problem(s): ${banner}`)
  const recorded = await ctx.calls()
  assertEqual(recorded.indexOf('save'), -1, 'Save reached the host with an invalid graph')
  /* Two problems, not one: the step has no instruction, and it also has no
   * incoming edge — a loose card is a second start, which the host refuses
   * too. The count is asserted rather than the bare list length so a refusal
   * that silently stops mentioning the wiring would be caught here. */
  assertEqual(await ctx.count('.pg-banner-list li'), 2, 'the banner did not list both problems')
  const listed = await ctx.text('.pg-banner-list')
  assert(/incoming edge/.test(listed || ''), `the wiring was not among the problems: ${listed}`)

  /* The sentence named the step it was about and stopped there, which left a
   * person reading an id and hunting for the card in the picture. The line is
   * now the way to that step: pressing it selects the step and puts the caret
   * in the box that clears the problem. */
  assertEqual(await ctx.count('[data-pg="problem-jump"]'), 1, 'the step problem is not a way to that step')
  const target = await ctx.attribute('[data-pg="problem-jump"]', 'data-node-id')
  assert(target, 'the problem line does not name the step it is about')
  /* Adding a step selects it, so the jump only proves itself from somewhere
   * else: look at a different step, then take the banner's word for it. */
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(160)
  assertEqual((await ctx.selectedIds()).join(','), 'brief', 'the other step did not take the selection')
  await ctx.click('[data-pg="problem-jump"]')
  await ctx.sleep(240)
  assertEqual((await ctx.selectedIds()).join(','), target, 'pressing the problem did not select that step')
  assertEqual(await ctx.count('.pg-side textarea'), 1, 'the step opened without its instruction box')
  assertEqual(
    await ctx.evaluate('document.activeElement && document.activeElement.tagName'),
    'TEXTAREA',
    'the caret did not land in the instruction box'
  )
})

check('toolbar', 'Save hands the edited graph to the host', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('.pg-node[data-node-id="brief"]')
  /* The instruction box is a deliberate one: it holds a draft until Submit, so
   * typing into it can never change the plan by accident. Blurring is not a
   * commit here — the button is. */
  await ctx.fill('#pg-node-brief-instruction', 'Say what the release is for.')
  await ctx.click('[data-pg="submit"]')
  await ctx.sleep(140)
  assert((await ctx.calls()).indexOf('save') === -1, 'the host was called before Save was pressed')
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(260)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('save') >= 0, 'Save never reached the host')
  const doc = await ctx.lastCall('save')
  const node = doc && doc.nodes ? doc.nodes.find((entry) => entry.id === 'brief') : null
  assert(node, 'the saved graph has no "brief" step')
  assertEqual(node.instruction, 'Say what the release is for.', 'the saved instruction')
  const banner = await ctx.text('.pg-banner')
  assert(!banner || !/problem\(s\)\. Fix them/i.test(banner), `Save refused a valid graph: ${banner}`)
})

check('toolbar', 'Refresh asks the host for the graph again', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(180)
  assert((await ctx.calls()).indexOf('refresh') >= 0, 'Refresh never reached the host')
})

check('toolbar', 'Refresh does not throw away unsaved work without asking', async (ctx) => {
  await ctx.open('view=canvas&graph=monkey-testing&layout=raw')

  /* One press on a clean document is one press: there is nothing to lose. */
  await ctx.clearCalls()
  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(200)
  assertEqual((await ctx.calls()).indexOf('refresh') >= 0, true, 'Refresh did not reload a clean plan')

  /* Dirty it, then press. Measured before the fix: the added node vanished,
   * eight cards became seven, and nothing was recorded anywhere - the loss
   * happened before a request, so only the DOM could say it happened. */
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-node'), before + 1, 'Add node added nothing, so this proves nothing')
  await ctx.clearCalls()

  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(240)
  assertEqual((await ctx.calls()).indexOf('refresh'), -1, 'Refresh reloaded a dirty plan without asking')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'the plan was replaced before the second press')
  assertEqual(await ctx.count('[data-pg="refresh-confirm"]'), 1, 'nothing on screen says a press is armed')
  const armed = await ctx.text('[data-pg="refresh-confirm"]')
  assert(armed && /discard/i.test(armed), `the armed button does not say what it does: ${armed}`)

  /* Escape backs out of it, like every other overlay in this editor. */
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  await ctx.key('Escape')
  await ctx.sleep(180)
  assertEqual(await ctx.count('[data-pg="refresh-confirm"]'), 0, 'Escape left the discard armed')

  /* Escape is a key nobody is told about, so the arm carries its own answer:
   * a Cancel beside it that puts Refresh back and keeps the steps. */
  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(180)
  const wayOut = await ctx.text('[data-pg="refresh-cancel"]')
  assertEqual(wayOut, 'Cancel', `the way out of the arm says ${JSON.stringify(wayOut)}`)
  await ctx.click('[data-pg="refresh-cancel"]')
  await ctx.sleep(180)
  assertEqual(await ctx.count('[data-pg="refresh-confirm"]'), 0, 'Cancel left the discard armed')
  assertEqual(await ctx.count('[data-pg="refresh"]'), 1, 'Cancel did not put Refresh back')
  assertEqual((await ctx.calls()).indexOf('refresh'), -1, 'Cancel reloaded the plan anyway')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'Cancel threw the work away')

  /* Arm it again and mean it. */
  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(180)
  await ctx.click('[data-pg="refresh-confirm"]')
  await ctx.sleep(220)
  assertEqual((await ctx.calls()).indexOf('refresh') >= 0, true, 'the second press never reloaded')
})

check('toolbar', 'a phone keeps every action on screen, even when the row must break', async (ctx) => {
  /* Two measured overflows. At 390 with a step added the row reached 393px
   * against a 390px viewport, and the page scrolled sideways. The armed discard
   * was worse: `Cancel` plus `Discard changes and reload` beside `Save` and
   * `Refresh` made the row 563px wide on a 390px screen, so the question and
   * its own answer sat off the edge. The row breaks only where it must. */
  const read = `(function(){
    var bar = document.querySelector('.pg-bar');
    var wide = [].slice.call(bar.querySelectorAll('.pg-btn')).filter(function (el) {
      var r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    }).length;
    return {
      height: Math.round(bar.getBoundingClientRect().height),
      sideways: bar.scrollWidth - bar.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      wide: wide
    };
  })()`
  /* A failed assertion here must not leave the next check at 390px. */
  try {
  for (const width of [390, 360]) {
    await ctx.resize(width, 844)
    await ctx.open('view=canvas&graph=monkey-testing&layout=raw')
    await ctx.sleep(240)
    await ctx.click('[data-pg="add-node"]')
    await ctx.sleep(260)
    const dirty = await ctx.evaluate(read)
    assert(dirty.height >= 40 && dirty.height <= 130,
      `the bar is ${dirty.height}px on a ${width}px phone with a step added`)
    assertEqual(dirty.wide, 0, `a control sits off the side of a ${width}px phone`)
    assert(dirty.sideways <= 0, `the bar scrolls sideways by ${dirty.sideways}px at ${width}`)
    assert(dirty.page <= 0, `the page scrolls sideways by ${dirty.page}px at ${width}`)

    await ctx.click('[data-pg="refresh"]')
    await ctx.sleep(260)
    assertEqual(await ctx.count('[data-pg="refresh-cancel"]'), 1,
      'a phone offers no way out of the armed discard')
    /* And the answer stays beside the question it answers: a row that breaks
     * between them turns one question into two unrelated buttons. */
    const pair = await ctx.evaluate(`(function(){
      var c = document.querySelector('[data-pg="refresh-cancel"]');
      var d = document.querySelector('[data-pg="refresh-confirm"]');
      if (!c || !d) return null;
      var a = c.getBoundingClientRect(), b = d.getBoundingClientRect();
      return { sameRow: Math.abs(a.top - b.top) < 8, gap: Math.round(b.left - a.right) };
    })()`)
    assert(pair !== null, 'the armed pair is not on screen')
    assert(pair.sameRow, `the question and its own answer were split across two rows at ${width}`)
    assert(pair.gap >= 0 && pair.gap <= 10,
      `the answer sits ${pair.gap}px from the question it answers at ${width}`)
    const armed = await ctx.evaluate(read)
    assertEqual(armed.wide, 0, `a control sits off the side of a ${width}px phone while the discard is armed`)
    assert(armed.sideways <= 0, `the armed bar scrolls sideways by ${armed.sideways}px at ${width}`)
    assert(armed.page <= 0, `the page scrolls sideways by ${armed.page}px at ${width}`)
    await ctx.click('[data-pg="refresh-cancel"]')
  }
  } finally {
    await ctx.resize(1280, 800)
  }
})

check('toolbar', 'Closing the dialog asks before it throws unsaved work away', async (ctx) => {
  /* The cross in the top corner reads like a window control, and it was acting
   * like one: a plan with an added step closed cleanly and the step was gone.
   * Measured before the fix: eight cards, one press, zero cards, and no host
   * call at all - the loss happened entirely in the client, so nothing outside
   * the DOM could report it. */
  await ctx.open('view=launcher&launcher=overlay')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-node'), before + 1, 'Add node added nothing, so this proves nothing')

  await ctx.click('[data-pg="overlay-close"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pgx-dialog'), 1, 'the first press closed a dirty editor')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'the plan was thrown away before the second press')
  assertEqual(await ctx.count('[data-pg="overlay-close-confirm"]'), 1, 'nothing on screen says the press is armed')
  const armed = await ctx.text('[data-pg="overlay-close-confirm"]')
  assert(armed && /discard/i.test(armed), `the armed cross does not say what it does: ${armed}`)

  /* Escape asks the same door, and backs out of the question rather than
   * answering it: the key people press to cancel must not be the key that
   * confirms. Two Escapes leave the editor open and disarmed — which is what
   * "no" looks like — and the cross is how a plan is actually discarded. */
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  await ctx.key('Escape')
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pgx-dialog'), 1, 'Escape closed a dirty editor')
  assertEqual(await ctx.count('[data-pg="overlay-close-confirm"]'), 0, 'Escape left the discard armed')

  /* Escape toggles the warning and never confirms it. The cross is what
   * discards, and it takes two presses. */
  await ctx.key('Escape')
  await ctx.sleep(220)
  assertEqual(await ctx.count('[data-pg="overlay-close-confirm"]'), 1, 'Escape did not warn a second time')

  /* The armed cross is the door out, and one more press takes it. */
  await ctx.click('[data-pg="overlay-close-confirm"]')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pgx-dialog'), 0, 'the armed cross never closed the dialog')

  /* A clean document still closes on one press: this is a warning, not a toll. */
  await ctx.evaluate(`window.__DEMO_OPEN__(); 'ok'`)
  await ctx.sleep(760)
  assertEqual(await ctx.count('.pgx-dialog'), 1, 'the overlay did not reopen')
  assertEqual(await ctx.count('[data-pg="overlay-close"]'), 1, 'a freshly read plan opened armed')
  await ctx.click('[data-pg="overlay-close"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pgx-dialog'), 0, 'a clean editor asked anyway')
})

check('commit', 'Approve refuses an unfinished step instead of sending it', async (ctx) => {
  /* Approve was the one press that skipped the check. Measured before this
   * line existed: press Add node, and the document grows a step with no
   * instruction. Save on it says "The plan has 2 problems." and sends
   * nothing; Approve on the *same* document called `onApprove` with all seven
   * nodes and painted "Approved." The editor was telling a person their plan
   * was accepted while its own Save button called it unsavable.
   *
   * Both presses now answer the same way about the same document, and the
   * sentence belongs to the plan rather than to the Save button, because
   * Approve reaches it too. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="add-node"]')
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(240)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('approve') === -1, 'Approve sent an invalid plan to the host')
  const banner = await ctx.text('.pg-banner')
  assert(banner && /The plan has 2 problems\./i.test(banner) && !/\(s\)/.test(banner), `no refusal banner, or it still spells problem(s): ${banner}`)
  assert(!/Approved/.test(banner), `the refusal was painted as a success: ${banner}`)
  assertEqual(await ctx.count('.pg-banner--ok'), 0, 'the refusal claims to be a confirmation')
  assertEqual(await ctx.count('.pg-banner--error'), 1, 'the refusal is not painted as an error')
  /* The list, not just the sentence: a person has to learn what to fix. */
  const listed = await ctx.text('.pg-banner-list')
  assert(/instruction/.test(listed || ''), `the step with no instruction was not named: ${listed}`)
})

check('commit', 'one problem is refused in the singular, with Fix it', async (ctx) => {
  /* The sentence was only ever written for a plural. Measured before this
   * check existed: clearing one step's title left the banner saying "The plan
   * has 1 problem(s). Fix them, then save or approve it." — a bracketed
   * plural and a plural pronoun on a count of one. The host writes "1
   * problem. Fix it" now, and so does this banner. */
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  await ctx.click('[data-pg="more-toggle"]')
  await ctx.fillAndBlur('#pg-node-scope-title', '')
  await ctx.sleep(160)
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(240)
  const banner = await ctx.text('.pg-banner')
  assert(/The plan has 1 problem\. Fix it, then save or approve it\./.test(banner), `the singular refusal was not painted: ${banner}`)
  assert(!/problem\(s\)|1 problems|Fix them/.test(banner), `the singular refusal carried plural wording: ${banner}`)
  const listed = await ctx.text('.pg-banner-list')
  assert(/title/.test(listed || ''), `the empty step was not named: ${listed}`)
})

check('commit', 'Approve sends the reviewed plan to the host', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(260)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('approve') >= 0, 'Approve never reached the host')
  const doc = await ctx.lastCall('approve')
  assert(doc && Array.isArray(doc.nodes) && doc.nodes.length === 6,
    'the approved document did not carry the six steps')
})

check('commit', 'Approve shows the sentence the host answered with', async (ctx) => {
  /* The press reached the host before this check existed — and that was all it
   * did. `onApprove` threw away the resolved value, so the host's
   * "Approved. The run starts at node ..." never reached the screen, the review
   * bar stayed over a run that had already started, and the only way to learn
   * otherwise was to reload. A decision has to answer. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.count('.pg-banner'), 0, 'a banner was already up before Approve')
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(400)
  const banner = await ctx.text('.pg-banner')
  assert(/Approved/.test(banner), `the banner did not carry the host sentence: ${banner}`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(banner), `a placeholder survived to the screen: ${banner}`)
  assertEqual(await ctx.count('.pg-banner--ok'), 1, 'the confirmation was painted as an error')
})

check('commit', 'Approving in the tab takes the review bar away', async (ctx) => {
  /* The same press, one level up. The canvas route has no host behind it, so
   * its plan cannot move; the overlay re-reads through `loadView`, which is what
   * the real panel does. Before the fix the overlay painted nothing at all, so
   * the bar sat over a run the host had already started — and the person's only
   * clue was that nothing had happened. */
  await ctx.open('view=launcher&launcher=overlay&graph=release-gate-review')
  assertEqual(await ctx.count('.pgx-dialog [data-pg="approve"]'), 1, 'the review bar was not offered')
  await ctx.click('.pgx-dialog [data-pg="approve"]')
  await ctx.sleep(600)
  const banner = await ctx.text('.pg-banner')
  assert(/Approved/.test(banner), `the tab did not show the host sentence: ${banner}`)
  assertEqual(await ctx.count('.pgx-dialog .pg-banner--ok'), 1, 'the confirmation was painted as an error')
  assertEqual(await ctx.count('.pgx-dialog [data-pg="approve"]'), 0, 'the review bar outlived the approval')
  assertEqual(await ctx.count('.pgx-dialog [data-pg="keep-planning"]'), 0, 'Keep planning outlived the approval')
})

check('commit', 'Keep planning clears the box it just delivered', async (ctx) => {
  /* `reviewNote` was never cleared, so the next round of review opened with the
   * previous round's feedback still in the box, and one Enter sent it back
   * again. The host received the note, so the box owed the person a blank. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.fill('[data-pg="review-note"]', 'Add a rollback line.')
  await ctx.click('[data-pg="keep-planning"]')
  await ctx.sleep(400)
  assertEqual(await ctx.lastCall('reject'), 'Add a rollback line.', 'the note the host received')
  assertEqual(await ctx.value('[data-pg="review-note"]'), '', 'the delivered note is still in the box')
  assert(/Kept in review/.test(await ctx.text('.pg-banner')), 'the host answer was not shown')
})

check('commit', 'Approve asks before it leaves the sentence unsent', async (ctx) => {
  /* The box beside Approve asks "What should change?" and Approve is the press
   * that says nothing should. A sentence typed there and then approved was
   * neither sent nor mentioned: the band closed over it and the plan ran. One
   * press now asks, in the words of the thing it does; a second one spends the
   * approval, and `Keep planning` is still the button that sends the sentence. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.fill('[data-pg="review-note"]', 'Add a rollback line.')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(220)
  const asked = await ctx.evaluate(`(function(){
    var b = document.querySelector('[data-pg="approve"]');
    return b ? { text: (b.textContent || '').trim(), title: b.getAttribute('title') || '' } : null;
  })()`)
  assert(asked !== null, 'the first press spent the approval instead of asking')
  assertEqual(asked.text, 'Approve without it', `the asking press says ${JSON.stringify(asked.text)}`)
  assert(/Keep planning/.test(asked.title),
    `the asking press does not say where the sentence goes: ${JSON.stringify(asked.title)}`)
  assertEqual((await ctx.calls()).indexOf('approve'), -1, 'the asking press already approved the plan')

  /* A new sentence is a new question, so typing takes the question back. */
  await ctx.fill('[data-pg="review-note"]', 'Add a rollback line, and a note.')
  assertEqual(await ctx.text('[data-pg="approve"]'), 'Approve', 'a new sentence kept the old question')

  /* A new sentence starts the question again: the press after it asks, and
   * only the press after that spends the approval. */
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(160)
  assertEqual(await ctx.text('[data-pg="approve"]'), 'Approve without it', 'a new sentence was approved without asking')

  /* The second press spends it, and the sentence was not smuggled in as a
   * rejection on the way. */
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(600)
  assert((await ctx.calls()).indexOf('approve') >= 0, 'the second press never reached the host')
  const doc = await ctx.lastCall('approve')
  assert(doc && Array.isArray(doc.nodes) && doc.nodes.length === 6,
    'the approved document did not carry the six steps')
  assertEqual((await ctx.calls()).indexOf('reject'), -1, 'approving sent the sentence as a rejection')
  assertEqual(await ctx.text('[data-pg="approve"]'), 'Approve', 'the asking label survived the approval')
})

check('commit', 'Approve says what is blocking it instead of going quiet', async (ctx) => {
  /* Measured: with an unsaved box in the step pane, Approve was `disabled` and
   * its reason lived only in a `title` — so Tab skipped the button and no
   * screen reader ever announced the sentence. It now does what Keep planning
   * already did: stays in the tab order, is announced as unavailable, and a
   * press names the step that is missing. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.clearHostCalls()
  const read = () => ctx.evaluate(`(function(){
    var b = document.querySelector('[data-pg="approve"]');
    return b ? { disabled: b.disabled, aria: b.getAttribute('aria-disabled'),
                 title: b.getAttribute('title') || '' } : null;
  })()`)
  const idle = await read()
  assert(idle !== null, 'the review band offers no Approve on the step route')
  assertEqual(idle.disabled, false, 'Approve starts out unreachable')
  assertEqual(idle.aria, null, 'Approve is announced as unavailable before anything is edited')

  /* One keystroke in the pane is enough: the document no longer matches what
   * the person is looking at, so approving would drop the sentence. */
  await ctx.fillAndBlur('.pg-insp-edit textarea', 'Read the brief and approve it.')
  await ctx.sleep(220)
  const blocked = await read()
  assertEqual(blocked.disabled, false, 'the gate takes the button out of the tab order')
  assertEqual(blocked.aria, 'true', 'the button is not announced as unavailable')
  assert(/Save the step/.test(blocked.title),
    `the reason is not on the control: ${JSON.stringify(blocked.title)}`)

  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(260)
  assertEqual((await ctx.calls()).indexOf('approve'), -1,
    'the press approved a plan while the pane held the sentence')
  const note = await ctx.text('.pg-banner--wait')
  assert(/Save the step/.test(note), `the press answered with ${JSON.stringify(note)}`)
  /* A refusal is not a failure: the banner used to open with "Something went
   * wrong." for a press the app handled exactly as designed. */
  assert(!/went wrong/i.test(note), `the refusal reads as a crash: ${JSON.stringify(note)}`)
  assertEqual(await ctx.count('.pg-banner--error'), 0, 'the refusal is painted as a failure')
  assertEqual(await ctx.text('[data-pg="approve"]'), 'Approve', 'the refused press still renamed itself')

  /* Saving the step lifts the gate, and the same press then reaches the host. */
  await ctx.click('[data-pg="submit"]')
  await ctx.sleep(700)
  const saved = await read()
  assert(saved && saved.aria === null, 'saving the step did not lift the gate')
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(900)
  assert((await ctx.calls()).indexOf('approve') >= 0, 'the press after saving never reached the host')
})

check('commit', 'Keep planning sends the sentence that was typed', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.fill('[data-pg="review-note"]', 'The gate needs a rollback line.')
  await ctx.click('[data-pg="keep-planning"]')
  await ctx.sleep(260)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('reject') >= 0, 'Keep planning never reached the host')
  assertEqual(await ctx.lastCall('reject'), 'The gate needs a rollback line.', 'the note sent back')
})

check('commit', 'Keep planning stays reachable while it waits for the sentence', async (ctx) => {
  /* Measured: with an empty box the button was `disabled`, and a disabled button
   * is not in the tab order -- Tab from the note box went straight to Approve,
   * so the one sentence that says why it is unavailable was never announced. It
   * keeps `aria-disabled` instead (focusable, announced as unavailable), and a
   * press with nothing to send puts the caret in the box rather than doing
   * nothing. The write is still refused: no reject leaves the page. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const read = () =>
    ctx.evaluate(
      `(function(){var b=document.querySelector('[data-pg="keep-planning"]');
        return JSON.stringify({disabled: b.disabled, aria: b.getAttribute('aria-disabled'), title: b.title})})()`
    )
  const idle = JSON.parse(await read())
  assertEqual(idle.disabled, false, 'a disabled button is not in the tab order')
  assertEqual(idle.aria, 'true', 'Keep planning does not announce that it is waiting')
  assertEqual(idle.title, 'Say what should change first.', 'the button did not say what it was waiting for')
  await ctx.focus('[data-pg="review-note"]')
  await ctx.key('Tab')
  await ctx.sleep(120)
  assertEqual(
    await ctx.evaluate('(function(){var a=document.activeElement;return a?a.getAttribute("data-pg"):null})()'),
    'keep-planning',
    'Tab from the note box never reaches Keep planning'
  )
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="keep-planning"]')
  await ctx.sleep(200)
  assertEqual((await ctx.calls()).indexOf('reject'), -1, 'an empty press still sent a reject')
  assertEqual(
    await ctx.evaluate('(function(){var a=document.activeElement;return a?a.getAttribute("data-pg"):null})()'),
    'review-note',
    'the empty press did not take the caret to the sentence it needs'
  )
  await ctx.fill('[data-pg="review-note"]', ' ')
  await ctx.sleep(140)
  const blank = JSON.parse(await read())
  assertEqual(blank.aria, 'true', 'a single space counted as a sentence')
  await ctx.fill('[data-pg="review-note"]', 'Add a rollback line.')
  await ctx.sleep(140)
  const typed = JSON.parse(await read())
  assertEqual(typed.aria, null, 'typing a sentence did not release the button')
  assertEqual(typed.title, '', 'the warning outlived the sentence it asked for')
})

check('commit', 'Enter in the feedback box keeps planning', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const point = await ctx.centre('[data-pg="review-note"]')
  await ctx.clickAt(point.x, point.y)
  await ctx.fill('[data-pg="review-note"]', 'Say who signs off.')
  await ctx.key('Enter')
  await ctx.sleep(240)
  assert((await ctx.calls()).indexOf('reject') >= 0, 'Enter in the feedback box did nothing')
  assertEqual(await ctx.lastCall('reject'), 'Say who signs off.', 'the note sent by Enter')
})

check('commit', 'Enter in an empty feedback box answers nothing, because it says nothing', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const point = await ctx.centre('[data-pg="review-note"]')
  await ctx.clickAt(point.x, point.y)
  await ctx.clearCalls()
  await ctx.key('Enter')
  await ctx.sleep(240)
  assertEqual((await ctx.calls()).indexOf('reject'), -1,
    'Enter in an empty box sent a rejection with no reason')
  await ctx.fill('[data-pg="review-note"]', '   ')
  await ctx.clearCalls()
  await ctx.key('Enter')
  await ctx.sleep(240)
  assertEqual((await ctx.calls()).indexOf('reject'), -1,
    'Enter in a box holding only spaces sent a rejection with no reason')
  await ctx.fill('[data-pg="review-note"]', 'Name the owner.')
  await ctx.clearCalls()
  await ctx.key('Enter')
  await ctx.sleep(240)
  assertEqual(await ctx.lastCall('reject'), 'Name the owner.', 'the note Enter sends once there is one')
})

check('commit', 'Continue the run appears only when the run waits on a person', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.count('[data-pg="release-gate"]'), 0,
    'a plan in review offered to continue a run that is not running')
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  assertEqual(await ctx.count('[data-pg="release-gate"]'), 1,
    'a run waiting on a human gate did not offer to continue')
  await ctx.click('[data-pg="release-gate"]')
  await ctx.sleep(260)
  assert((await ctx.calls()).indexOf('approve') >= 0, 'Continue the run never reached the host')
})

check('commit', 'the bar says what the run is waiting for, not just that it runs', async (ctx) => {
  /* Measured at 1280 on `graph=release-gate`: the chip read `Running` with a
   * primary that read `Continue the run` two hundred pixels to its right. The
   * bar answered "is this moving?" twice on one line and the two answers
   * disagreed. A run standing on a human gate is `running` in the data and
   * cannot move until a person says so; the chip now says which of the two a
   * person is looking at, and the button keeps saying what pressing it does. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  assertEqual(await ctx.text('.pg-bar-lead .pg-chip'), 'Waiting for you',
    'the bar claimed a run was moving while it stood on a human gate')
  assert((await ctx.attribute('.pg-bar-lead .pg-chip', 'class')).indexOf('pg-chip--waiting') >= 0,
    'the waiting chip is not marked as its own state')
  assert((await ctx.attribute('.pg-bar-lead .pg-chip', 'title')).indexOf('Acknowledge the console gate') >= 0,
    'the chip does not name the step it is waiting at')
  assertEqual(await ctx.text('[data-pg="release-gate"]'), 'Continue the run',
    'the button beside the chip stopped saying what pressing it does')
  /* The negative control: a run on a step the model owns still reads
   * `Running`. Without this, a chip that always said `Waiting for you` would
   * pass the three assertions above and tell nobody anything. */
  await ctx.open('view=canvas&graph=monkey-testing&layout=raw')
  assertEqual(await ctx.text('.pg-bar-lead .pg-chip'), 'Running',
    'a run the model owns was labelled as waiting for a person')
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.count('.pg-bar-lead .pg-chip'), 0,
    'review grew a chip back beside the band that already says it')
  /* And on a phone it is not painted at all: its `title` names the step, which
   * no touch screen shows, and its words repeat the primary beside it. Measured
   * the day it shipped, it also did not fit — at 390 the chip painted 18..111
   * while the action group began at 86, so the badge sat on `Add step`. */
  await ctx.resize(390, 844)
  await ctx.sleep(240)
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const phone = await ctx.evaluate(`(function(){
    var chip = document.querySelector('.pg-bar-lead .pg-chip');
    var lead = document.querySelector('.pg-bar-lead');
    var add = document.querySelector('[data-pg="add-node"]');
    function box(el){ if (!el) return null; var r = el.getBoundingClientRect(); return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) }; }
    return { chip: chip ? box(chip) : null, lead: box(lead), add: box(add) };
  })()`)
  assert(phone.chip === null || phone.chip.w === 0,
    `the waiting chip is still painted at 390 (${phone.chip ? phone.chip.w + 'px wide' : 'null'}), over a group starting at ${phone.add ? phone.add.x : '?'}`)
  await ctx.resize(1280, 800)
  await ctx.sleep(260)
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  assertEqual(await ctx.text('.pg-bar-lead .pg-chip'), 'Waiting for you',
    'the chip did not come back when the window widened')
})

check('commit', 'a host that never answers says so instead of going quiet', async (ctx) => {
  /* Measured against a host call that never settles: 1.5s after the press the
   * screen was byte-identical to the moment before it — grey buttons still
   * reading "Approve" and "Keep planning", no banner, no sentence — and it was
   * still identical 9s later. `Save` had always said "Saving..."; the two
   * buttons that decide a run's fate went silent at exactly the moment the
   * person needed to know whether their press had landed.
   *
   * `?hang=approve` is the demo page's stub returning a promise that never
   * settles, which is what a disconnected host, a locking store or a dropped
   * socket looks like from the canvas. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw&hang=approve')
  assertEqual(await ctx.count('.pg-banner'), 0, 'something was already saying the host was slow')

  const idle = await ctx.text('[data-pg="approve"]')
  await ctx.click('[data-pg="approve"]')
  await ctx.sleep(1200)

  /* The label names the wait within a second, so the press visibly landed. */
  const waiting = await ctx.text('[data-pg="approve"]')
  assert(waiting !== idle, `the button still said "${waiting}" after the press`)
  assert(!/\.\.\.$/.test(idle), 'the resting label already ended in an ellipsis, so this proves nothing')

  /* And the banner names it with a number once the wait stops being ordinary.
   * Before the threshold the two buttons have to stay quiet: a host that
   * answers in 20ms must never see a notice flash. */
  assertEqual(await ctx.count('.pg-banner--wait'), 0,
    'a millionth-of-a-second press was already being described as a wait')

  await ctx.sleep(4200)
  assertEqual(await ctx.count('.pg-banner--wait'), 1, 'a host that never answered said nothing at all')
  const said = await ctx.text('.pg-banner--wait')
  assert(/\d+s/.test(said), `the banner does not carry a number: ${said}`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(said), `the banner printed a placeholder: ${said}`)
  assert(!/error\.PLAN_GRAPH_/.test(said), `the banner printed a key: ${said}`)
  /* It says the two things a person needs, and says them plainly: nothing has
   * been written, and reloading is the way out. */
  assert(/saved|save/i.test(said), `the banner does not say whether anything was saved: ${said}`)

  /* Whatever it tells the reader to do has to be something they can do while
   * it is on screen. The first draft said "reload the plan", which is the
   * refresh button's job — and that button is disabled for exactly as long as
   * the banner is up, so the advice named a control that was dead at the
   * moment it was given. Measured: `refreshDisabled: true` at +5.2s. The
   * escape hatch is therefore the page, which the reader always owns. */
  const dead = await ctx.attribute('[data-pg="refresh"]', 'disabled')
  assert(dead !== null, 'the refresh control vanished, so this proves nothing')
  assert(dead === '', `the refresh button was usable while the banner spoke, so this proves nothing: ${dead}`)
  assert(/reload the page/i.test(said), `the banner does not name an escape hatch the reader has: ${said}`)
  assert(!/reload the plan/i.test(said),
    `the banner points at the refresh button, which is disabled while it speaks: ${said}`)

  /* The clock counts rather than freezing on its first reading. */
  await ctx.sleep(1400)
  const later = await ctx.text('.pg-banner--wait')
  assert(later !== said, `the banner stopped counting: ${later}`)

  /* The rest of the editor is still usable while it waits: a stuck call is not
   * a reason to make the plan unreadable, and only the controls that would
   * race the pending write are disabled. */
  assertEqual(await ctx.count('.pg-root'), 1, 'the editor unmounted while waiting')
  assertEqual(await ctx.count('.pg-node') > 0, true, 'the plan disappeared while waiting')
})

/* ------------------------------------------------------------------ */
/* 2. the canvas                                                      */
/* ------------------------------------------------------------------ */

check('canvas', 'Right-click on empty canvas offers every kind, and creates one', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  const point = await ctx.emptyPoint()
  await ctx.clickAt(point.x, point.y, 'right')
  assertEqual(await ctx.count('.pg-ctx'), 1, 'the context menu did not open')
  assertEqual(await ctx.count('.pg-ctx-item'), 5, 'the menu does not offer all five kinds')
  assertEqual(await ctx.count('.pg-ctx-check'), 0, 'a kind was marked current on empty canvas')
  const heading = await ctx.text('.pg-ctx-head')
  assert(/add a step here/i.test(heading || ''), `unexpected menu heading: ${heading}`)
  await ctx.click('[data-pg="ctx-check"]')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'no step was created')
  assertEqual(await ctx.count('.pg-ctx'), 0, 'the menu stayed open after choosing')
  const selected = await ctx.selectedIds()
  assertEqual(selected.length, 1, 'the created step was not selected')
  const kind = await ctx.text(`.pg-node[data-node-id="${selected[0]}"] .pg-node-kind`)
  assert(/check/i.test(kind || ''), `the created step is not the kind that was chosen: ${kind}`)
})

check('canvas', 'Right-click on a step retypes it in place', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const point = await ctx.nodePoint('stage')
  await ctx.clickAt(point.x, point.y, 'right')
  assertEqual(await ctx.count('.pg-ctx'), 1, 'the context menu did not open on a step')
  assertEqual(await ctx.count('.pg-ctx-check'), 1, 'the current kind is not marked')
  const heading = await ctx.text('.pg-ctx-head')
  assert(/change this step/i.test(heading || ''), `unexpected menu heading: ${heading}`)
  await ctx.click('[data-pg="ctx-delegate"]')
  await ctx.sleep(160)
  const kind = await ctx.text('.pg-node[data-node-id="stage"] .pg-node-kind')
  assert(/delegate/i.test(kind || ''), `the step did not become a delegate: ${kind}`)
  assertEqual(await ctx.count('.pg-node'), 6, 'retyping a step changed how many steps there are')
})

check('canvas', 'Choosable kinds cannot make a decision with no branches', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* `brief` has exactly one way out, so it cannot become a decision: a
   * decision with one branch is not a decision. */
  const point = await ctx.nodePoint('brief')
  await ctx.clickAt(point.x, point.y, 'right')
  await ctx.click('[data-pg="ctx-decide"]')
  await ctx.sleep(200)
  const banner = await ctx.text('.pg-banner')
  assert(banner && /two branches/i.test(banner), `no refusal for a one-branch decision: ${banner}`)
  const kind = await ctx.text('.pg-node[data-node-id="brief"] .pg-node-kind')
  assert(!/decision/i.test(kind || ''), 'the step became a decision anyway')
})

check('canvas', 'Dragging a step moves it', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.box('.pg-node[data-node-id="stage"]')
  const point = await ctx.nodePoint('stage')
  await ctx.drag(point, { x: point.x + 120, y: point.y + 90 })
  const after = await ctx.box('.pg-node[data-node-id="stage"]')
  assert(Math.abs(after.x - before.x) > 60, `the step did not move horizontally: ${before.x} to ${after.x}`)
  assert(Math.abs(after.y - before.y) > 40, `the step did not move vertically: ${before.y} to ${after.y}`)
})

check('canvas', 'Dragging from a port draws a new edge', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const edgesBefore = await ctx.count('.pg-edge-line')
  /* This plan is wide enough that the fit stops at its legibility floor (55%)
   * and overflows to the right, where the side pane covers the last card's
   * out-port — measured: the port sits at x=946 and the pane starts at 943.
   * A person zooms out one step, so that is what this does; a pan large enough
   * to clear it would push the drop target off the left edge instead. */
  await ctx.key('-')
  const reachable = await ctx.evaluate(`(function(){
    var p = document.querySelector('.pg-node[data-node-id="handoff"] .pg-port--out');
    if (!p) return null;
    var r = p.getBoundingClientRect();
    var el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return el ? el.className : null;
  })()`)
  assert(/pg-port/.test(reachable || ''), `the out-port is not reachable after zooming out: ${reachable}`)
  const from = await ctx.centre('.pg-node[data-node-id="handoff"] .pg-port--out')
  const viewport = await ctx.box('.pg-viewport')
  const to = await ctx.nodePoint('brief')
  assert(to.x > viewport.x && to.x < viewport.x + viewport.width,
    `the drop target is outside the canvas: ${Math.round(to.x)} vs ${Math.round(viewport.x)}..${Math.round(viewport.x + viewport.width)}`)
  /* Drop on the card itself, not at an offset from it: `nodePoint` already
   * returns the card's CENTRE, and at 55% zoom a card is only ~57px tall, so
   * an extra +30/+30 lands just outside the bottom edge and the drop finds no
   * target. Measured: release at centre+30 created no edge; release at the
   * centre created one. */
  await ctx.drag(from, to, 12)
  const edgesAfter = await ctx.count('.pg-edge-line')
  assertEqual(edgesAfter, edgesBefore + 1, 'edge count after dragging from a port')
  const selected = await ctx.evaluate('document.querySelectorAll(\'.pg-edge--selected\').length')
  assertEqual(selected, 1, 'the new edge was not selected')
})

check('canvas', 'a port keeps a grab area you can hit when the view is zoomed out', async (ctx) => {
  /* The dot is 12 world px and painted 12px on screen at the default zoom: half
   * of the 24px a pointer target needs, and a press that misses it starts a
   * marquee instead. The band `elementFromPoint` still calls the port is what a
   * person is aiming at, so that is the measurement, not the dot's box. It was
   * 16px (a ring sized to look right); it is 24px now, which is the number
   * WCAG 2.5.8 asks for, and the floor below pins it rather than the number
   * that happened to be true when the check was written. */
  await ctx.open('view=canvas&graph=monkey-testing')
  const band = `(function(){
    var port = document.querySelector('.pg-node .pg-port--out');
    if (!port) return null;
    var r = port.getBoundingClientRect();
    var x = Math.round(r.left + r.width / 2);
    var y = Math.round(r.top + r.height / 2);
    var owns = function (dy) {
      var top = document.elementFromPoint(x, y + dy);
      return !!(top && top.classList && top.classList.contains('pg-port'));
    };
    var up = 0;
    var down = 0;
    while (up < 40 && owns(-(up + 1))) up += 1;
    while (down < 40 && owns(down + 1)) down += 1;
    return up + down + 1;
  })()`;
  const near = await ctx.evaluate(band)
  assert(typeof near === 'number' && near >= 24, `a port is ${near}px tall to grab at the default zoom`)
  await ctx.key('-')
  await ctx.key('-')
  await ctx.key('-')
  const far = await ctx.evaluate(band)
  assert(typeof far === 'number' && far >= 24, `a port is ${far}px tall to grab when zoomed out`)
  assert(Math.abs(far - near) <= 3, `the grab band went from ${near}px to ${far}px with the zoom`)
})

check('canvas', 'a wire is as easy to press zoomed out as zoomed in', async (ctx) => {
  /* The hit band was 14 *world* pixels, so it shrank with the view: measured
   * with `elementFromPoint` on the same wire, 9px of screen at the default
   * zoom and 7px after two presses of `-`. A person aiming at a hairline
   * needs the band in screen pixels, which is what `non-scaling-stroke`
   * keeps it. Both ends are measured, and the second assertion is that the
   * number did not move -- a fixed band and a shrinking one agree at exactly
   * one zoom, so equality across two zooms is the property, not the width. */
  await ctx.open('view=canvas&graph=monkey-testing')
  const band = `(function(){
    var hits = Array.prototype.slice.call(document.querySelectorAll('.pg-edge-hit'));
    var el = null;
    for (var i = 0; i < hits.length; i += 1) {
      var b = hits[i].getBoundingClientRect();
      if (b.width > 120) { el = hits[i]; break; }
    }
    if (!el) return null;
    var box = el.getBoundingClientRect();
    var x = Math.round(box.left + box.width / 2);
    var y = Math.round(box.top + box.height / 2);
    var owns = function (dy) {
      var top = document.elementFromPoint(x, y + dy);
      return !!(top && top.classList && top.classList.contains('pg-edge-hit'));
    };
    var up = 0;
    var down = 0;
    while (up < 40 && owns(-(up + 1))) up += 1;
    while (down < 40 && owns(down + 1)) down += 1;
    return up + down + 1;
  })()`;
  const near = await ctx.evaluate(band)
  assert(typeof near === 'number' && near >= 12, `the wire is ${near}px tall to press at the default zoom`)
  await ctx.key('-')
  await ctx.key('-')
  const far = await ctx.evaluate(band)
  assert(typeof far === 'number' && far >= 12, `the wire is ${far}px tall to press once zoomed out`)
  assert(Math.abs(far - near) <= 2, `the press band went from ${near}px to ${far}px with the zoom`)
})

check('canvas', 'A loop drawn through the first step is refused, not saved', async (ctx) => {
  /* The defect this closes: draw a back-edge into the start and the editor said
   * nothing. It painted the Start badge anyway (the derivation fell back to
   * "the first node"), took the save, and the host refused the file afterwards.
   * Now the wiring rules are checked here, in the same list as the missing
   * instruction, so the refusal appears while the edge is still the obvious
   * suspect. */
  await ctx.open('view=canvas&graph=monkey-testing&layout=raw')
  await ctx.key('-')
  const from = await ctx.centre('.pg-node[data-node-id="report"] .pg-port--out')
  const to = await ctx.nodePoint('preflight')
  await ctx.drag(from, to, 12)
  await ctx.sleep(160)

  /* The badge must be gone before Save is pressed: a plan with no start has no
   * card claiming to be one. */
  assertEqual(await ctx.count('.pg-node-start'), 0, 'a card still claims to be the start')

  await ctx.click('[data-pg="save"]')
  await ctx.sleep(240)
  assertEqual((await ctx.calls()).indexOf('save'), -1, 'the loop was handed to the host')
  const banner = await ctx.text('.pg-banner')
  assert(banner && /The plan has \d+ problems?\. Fix (them|it), then save or approve it\./.test(banner) && !/\(s\)/.test(banner), `no refusal banner, or it still spells problem(s): ${banner}`)
  const listed = await ctx.text('.pg-banner-list')
  assert(/one node must start the graph/.test(listed || ''), `the refusal did not name the rule: ${listed}`)
})

check('canvas', 'A refusal longer than the banner is truncated and says so', async (ctx) => {
  /* The defect this closes: the list was `slice(0, 8)` with nothing after it,
   * so a plan with thirteen problems showed eight. Fix those eight, press Save
   * again, and the same sentence came back with five problems nobody had
   * mentioned — each round costing a full round trip to learn one more batch.
   *
   * The plan is made by pressing Add node, because that is how a person makes
   * one: the button is wired to a real world point and each press commits. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  for (let index = 0; index < 12; index++) {
    await ctx.click('[data-pg="add-node"]')
    await ctx.sleep(60)
  }
  const after = await ctx.count('.pg-node')
  assert(after === before + 12, `Add node added ${after - before} steps, not 12`)

  await ctx.click('[data-pg="save"]')
  await ctx.sleep(400)
  assertEqual((await ctx.calls()).indexOf('save'), -1, 'an invalid plan was handed to the host')

  const headline = await ctx.text('.pg-banner div')
  const total = Number((/(\d+) problem/.exec(headline) || [])[1])
  assert(total > 8, `this plan only has ${total} problems, so nothing was truncated`)

  const listed = await ctx.count('.pg-banner-list li')
  assertEqual(listed, 9, 'the banner listed ' + listed + ' lines, not eight problems and a count')

  const more = await ctx.evaluate(
    '(function(){var l=document.querySelectorAll(".pg-banner-list li");return l.length?l[l.length-1].textContent:""})()'
  )
  const hidden = Number((/(\d+) more/.exec(more) || [])[1])
  assertEqual(hidden, total - 8, `the muted line offered ${hidden} of the ${total - 8} problems it stood for`)
})

check('canvas', 'a notice floats over the canvas instead of pushing it down', async (ctx) => {
  /* The defect this closes: notices sat in the flow between the toolbar and the
   * canvas, so producing one moved every card down by its height and left it
   * there. Measured on a refused save, `.pg-body` went from y 84 to 153 — the
   * next click then landed 69px above the step the user aimed at, and the
   * action that cleared the notice moved everything again. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(200)
  const before = await ctx.box('.pg-body')
  assert(before, 'the canvas has no body to measure')
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(400)
  const after = await ctx.box('.pg-body')
  assertEqual(after.y, before.y, 'a notice pushed the canvas down')
  assertEqual(after.height, before.height, 'a notice made the canvas shorter')
  const banner = await ctx.box('.pg-banner')
  assert(banner, 'the refusal is not on screen at all')
  assert(
    banner.y >= before.y - 1 && banner.y + banner.height <= before.y + before.height + 1,
    'the notice is not over the canvas: ' + JSON.stringify({ banner: banner, body: before })
  )
  const role = await ctx.evaluate(
    '(function(){var b=document.querySelector(".pg-banner");return b?b.getAttribute("role"):null})()'
  )
  assertEqual(role, 'alert', 'a refused save is not announced as something that interrupts')

  /* A refusal used to be permanent until the next action, and the action the
   * sentence asks for is a fix — so reading it and then working on the plan
   * was impossible without first doing something else. */
  const close = await ctx.box('[data-pg="notice-dismiss"]')
  assert(close, 'the notice cannot be put down')
  assert(
    close.width >= 24 && close.height >= 24,
    'the dismiss control is under 24 by 24: ' + JSON.stringify(close)
  )
  await ctx.click('[data-pg="notice-dismiss"]')
  await ctx.sleep(150)
  assertEqual(await ctx.count('.pg-banner'), 0, 'the notice stayed up after Dismiss')
  const still = await ctx.box('.pg-body')
  assertEqual(still.y, before.y, 'dismissing the notice moved the canvas')
})

check('canvas', 'A plain drag on the background pans the view', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.transform('.pg-world')
  const point = await ctx.emptyPoint()
  await ctx.drag(point, { x: point.x + 90, y: point.y + 70 })
  const after = await ctx.transform('.pg-world')
  assert(after !== before, 'a plain drag did not pan the view')
  assertEqual(await ctx.count('.pg-marquee'), 0, 'a plain drag drew a selection box')
})

check('canvas', 'A click that never moved clears the selection', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('.pg-node[data-node-id="stage"]')
  assertEqual((await ctx.selectedIds()).length, 1, 'clicking a step did not select it')
  const point = await ctx.emptyPoint()
  await ctx.clickAt(point.x, point.y)
  assertEqual((await ctx.selectedIds()).length, 0, 'clicking empty canvas left the step selected')
})

check('canvas', 'Shift and drag selects several steps', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const first = await ctx.box('.pg-node[data-node-id="brief"]')
  const second = await ctx.box('.pg-node[data-node-id="gate"]')
  const left = Math.min(first.x, second.x) - 40
  const top = Math.min(first.y, second.y) - 40
  const right = Math.max(first.x + first.width, second.x + second.width) + 40
  const bottom = Math.max(first.y + first.height, second.y + second.height) + 40
  await ctx.key('Shift')
  await cdpShiftDrag(ctx, left, top, right, bottom)
  const chosen = await ctx.selectedIds()
  assert(chosen.length >= 2, `shift-drag selected ${chosen.length} step(s)`)
})

/** Shift-drag through a rectangle. Kept out of the main helper list because it
 *  is the one drag that must carry a modifier from press to release. */
async function cdpShiftDrag(ctx, left, top, right, bottom) {
  await ctx.evaluate(`(function(){
    var el = document.querySelector('.pg-viewport');
    var r = el.getBoundingClientRect();
    var opts = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 7, isPrimary: true, shiftKey: true };
    el.dispatchEvent(new PointerEvent('pointerdown', Object.assign({}, opts, { clientX: ${Math.round(left)}, clientY: ${Math.round(top)} })));
    var steps = 10;
    for (var i = 1; i <= steps; i += 1) {
      var t = i / steps;
      window.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, opts, {
        clientX: ${Math.round(left)} + (${Math.round(right)} - ${Math.round(left)}) * t,
        clientY: ${Math.round(top)} + (${Math.round(bottom)} - ${Math.round(top)}) * t
      })));
    }
    window.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, opts, { buttons: 0, clientX: ${Math.round(right)}, clientY: ${Math.round(bottom)} })));
    return 'ok';
  })()`)
  await ctx.sleep(200)
}

check('canvas', 'The legend hides, comes back, and can be dragged', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.count('.pg-legend'), 1, 'the legend is not on screen to begin with')
  /* Folded by default, and the bar carries one control plus its drag grip.
   * Hiding is a view action and lives in the overflow menu: a cross that only
   * existed while the rows did meant dismissing a folded bar cost a press that
   * made it bigger first. */
  assertEqual(await ctx.count('[data-pg="legend-hide"]'), 0, 'the bar still carries a hide control')
  assertEqual(await ctx.count('[data-pg="legend-toggle"]'), 1, 'a folded legend has no way to open')
  await ctx.click('[data-pg="legend-toggle"]')
  await ctx.sleep(140)
  assertEqual(await ctx.count('[data-pg="legend-hide"]'), 0, 'the open panel still carries a hide control')
  await ctx.click('[data-pg="more"]')
  await ctx.sleep(160)
  assertEqual(await ctx.count('[data-pg="legend-visibility"]'), 1, 'the menu offers no way to hide the legend')
  assert(/legend/i.test(await ctx.text('[data-pg="legend-visibility"]')), 'the menu row does not say what the press does')
  await ctx.click('[data-pg="legend-visibility"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-legend'), 0, 'the legend did not hide')
  /* The same row is the way back, with the verb the other way round. */
  await ctx.click('[data-pg="more"]')
  await ctx.sleep(160)
  assert(/show/i.test(await ctx.text('[data-pg="legend-visibility"]')), 'a hidden legend still offers to hide itself')
  await ctx.key('Escape')
  await ctx.sleep(160)
  assertEqual(await ctx.count('[data-pg="legend-show"]'), 1, 'no way back appeared after hiding')
  await ctx.click('[data-pg="legend-show"]')
  assertEqual(await ctx.count('.pg-legend'), 1, 'the legend did not come back')
  const before = await ctx.box('.pg-legend')
  const grip = await ctx.centre('[data-pg="legend-grip"]')
  await ctx.drag(grip, { x: grip.x - 150, y: grip.y - 90 })
  const after = await ctx.box('.pg-legend')
  assert(Math.abs(after.x - before.x) > 60, `the legend did not move: ${before.x} to ${after.x}`)
  /* The harness clears the stored place before each load so screenshots are
   * reproducible; `keeplegend=1` is the honest opt-out for the one check that
   * is ABOUT remembering. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw&keeplegend=1')
  const remembered = await ctx.box('.pg-legend')
  assert(Math.abs(remembered.x - after.x) < 8,
    'the legend forgot where it was put across a reload')
})

check('canvas', 'The legend key folds away and the canvas gets its height back', async (ctx) => {
  /* The swatch dictionary is reference material and it was the heaviest thing
   * on the canvas: measured in a 482px-tall viewport the panel took 262px,
   * of which 149px was rows of colour chips, while the plan underneath had
   * barely 300px to be drawn in. It is folded by default now.
   *
   * The key line is NOT folded. An affordance nobody can find is not an
   * affordance, and those six chords are the only way into a menu of view
   * actions — so the line stays on screen while the dictionary goes.
   *
   * Nothing above proved any of this: `legend-toggle` is the control the fold
   * added, and no check had ever pressed it. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')

  const folded = await ctx.evaluate(`(function(){
    function box(sel){ var el = document.querySelector(sel); if (!el) return null;
      var r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) }; }
    var toggle = document.querySelector('[data-pg="legend-toggle"]');
    return {
      panel: box('.pg-legend'),
      rows: box('.pg-legend-rows'),
      keys: box('.pg-legend-keys'),
      foot: box('.pg-legend-foot'),
      footText: (document.querySelector('.pg-legend-foot') || {}).textContent || '',
      viewport: box('.pg-viewport'),
      expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      label: toggle ? (toggle.getAttribute('aria-label') || '') : null
    };
  })()`)

  /* Folded is the shipping default. If the panel reopened itself on load the
   * measurement that justified the fold would be undone without a word. */
  assertEqual(folded.expanded, 'false', 'the legend dictionary is open by default')
  assertEqual(folded.rows, null, 'the legend still paints its swatch rows')
  assert(folded.keys !== null && folded.keys.h > 0, 'the shortcut line was folded away with the dictionary')
  /* The sentence that says a wire can be drawn at all was folded with the
   * rows, so the only mention of the gesture lived behind a disclosure. */
  assert(folded.foot !== null && folded.foot.h > 0, 'the drag sentence was folded away with the dictionary')
  assert(/drag/i.test(folded.footText), `the legend no longer says how a connection is made: ${JSON.stringify(folded.footText)}`)
  assert(folded.label.length > 0, 'the fold button has no accessible name')

  const foldedPanel = folded.panel.h
  const foldedViewport = folded.viewport.h

  await ctx.click('[data-pg="legend-toggle"]')
  await ctx.sleep(200)

  const open = await ctx.evaluate(`(function(){
    function box(sel){ var el = document.querySelector(sel); if (!el) return null;
      var r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) }; }
    var toggle = document.querySelector('[data-pg="legend-toggle"]');
    return {
      panel: box('.pg-legend'),
      rows: box('.pg-legend-rows'),
      keys: box('.pg-legend-keys'),
      viewport: box('.pg-viewport'),
      expanded: toggle ? toggle.getAttribute('aria-expanded') : null
    };
  })()`)

  assertEqual(open.expanded, 'true', 'pressing the fold button did not say it was open')
  assert(open.rows !== null && open.rows.h > 80, 'the swatch rows did not appear, or appeared empty')
  assert(open.keys !== null && open.keys.h > 0, 'the shortcut line vanished when the dictionary opened')
  /* The dictionary is what makes the panel tall, and it is tall enough that
   * folding it is a real saving rather than a rounding difference. */
  assert(open.panel.h - foldedPanel > 50,
    `the fold only changes the panel by ${open.panel.h - foldedPanel}px`)
  assert(open.viewport.h <= foldedViewport,
    'the canvas did not give up the space the legend took')

  /* And it folds again. A disclosure that only opens is a button, not a
   * disclosure. */
  await ctx.click('[data-pg="legend-toggle"]')
  await ctx.sleep(200)
  const again = await ctx.evaluate(`(function(){
    var toggle = document.querySelector('[data-pg="legend-toggle"]');
    return {
      expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      rows: document.querySelectorAll('.pg-legend-rows').length,
      keys: document.querySelectorAll('.pg-legend-keys').length,
      foot: document.querySelectorAll('.pg-legend-foot').length
    };
  })()`)
  assertEqual(again.expanded, 'false', 'the fold button never folded it back')
  assertEqual(again.rows, 0, 'the rows survived a second press')
  assertEqual(again.keys, 1, 'the shortcut line did not survive the round trip')
  assertEqual(again.foot, 1, 'the drag sentence did not survive the round trip')

  /* Below 560 there is no keyboard to press, and the panel was spending 44px of
   * height and 135px of width on a 200px paragraph about chords: measured at
   * 390 it was 218x82 of a 563px canvas. The keys line leaves the screen there,
   * the panel becomes an 83x38 pill, and the swatch rows still open from it —
   * what a touch screen can use stays, what it cannot press goes. */
  await ctx.resize(390, 844)
  await ctx.sleep(220)
  const phone = await ctx.evaluate(`(function(){
    function box(sel){ var el = document.querySelector(sel); if (!el) return null; var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    return { panel: box('.pg-legend'), keys: box('.pg-legend-keys') };
  })()`)
  assert(phone.panel !== null, 'the legend left a narrow window entirely')
  assert(phone.keys === null || phone.keys.h === 0,
    `at 390 the panel still prints the shortcut line, ${phone.keys ? phone.keys.w + 'x' + phone.keys.h : 'null'}`)
  assert(phone.panel.w <= 120 && phone.panel.h <= 48,
    `at 390 the folded panel is still ${phone.panel.w}x${phone.panel.h}`)

  await ctx.click('[data-pg="legend-toggle"]')
  await ctx.sleep(220)
  const phoneOpen = await ctx.evaluate(`(function(){
    return { rows: document.querySelectorAll('.pg-legend-rows').length, keys: document.querySelectorAll('.pg-legend-keys').length };
  })()`)
  assert(phoneOpen.rows > 0, 'the pill would not open its swatch rows on a narrow window')
  assertEqual(phoneOpen.keys, 1, 'the key line left the document rather than the screen')

  await ctx.resize(1280, 800)
  await ctx.sleep(240)
  const wide = await ctx.evaluate(`(function(){
    var el = document.querySelector('.pg-legend-keys'); if (!el) return null;
    var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) };
  })()`)
  assert(wide !== null && wide.h > 20, 'the shortcut line is gone at 1280 as well')

  /* The line is painted one chip per pair, because a single text node wrapped
   * inside a pair: at 240px "+ −" ended a line and "zoom" began the next. A
   * chip that can break is the same defect in a smaller box. */
  const chips = await ctx.evaluate(`(function(){
    function box(el){ var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    return Array.prototype.slice.call(document.querySelectorAll('.pg-legend-key')).map(function (el) {
      return { text: el.textContent.trim(), h: box(el).h, ws: getComputedStyle(el).whiteSpace };
    });
  })()`)
  assert(chips.length === 7, `the shortcut line is ${chips.length} chips, not the seven pairs it is written as`)
  const broken = chips.filter((chip) => chip.ws !== 'nowrap' || chip.h > 20)
  assert(broken.length === 0, 'a shortcut pair can still break across lines: ' + JSON.stringify(broken))
})

/* ------------------------------------------------------------------ */
/* 3. the keyboard                                                    */
/* ------------------------------------------------------------------ */

check('canvas', 'A label on a wire is not buried under the card it crosses', async (ctx) => {
  /* The labels used to be drawn in the same <svg> as the wires, and that svg
   * paints BEFORE `.pg-world`, so any plate whose midpoint landed under a card
   * was covered by it. Measured on this graph: the "ship without a smoke"
   * plate — the predicate that sends the run back — sat 100% under the gate
   * card. It was painted, and nobody could read it.
   *
   * The fix is a second <svg> that paints after the cards. This check pins the
   * three facts that make it work: the layer exists, it comes after the cards,
   * and the wires still come before them (a wire lifted over a card would
   * strike a line through the title it connects, which is worse than the bug).
   *
   * The measured cost is recorded rather than hidden: a plate over a card now
   * hides the letters under it. That is 7.4 x 2.0px of one title's corner,
   * read as real ink by walking the card's text nodes with a Range, not as the
   * 284px2 of empty box space an element-box probe reports. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')

  const paint = await ctx.evaluate(`(function(){
    var vp = document.querySelector('.pg-viewport');
    var wire = vp.querySelector('svg.pg-edges');
    var world = vp.querySelector('.pg-world');
    var labels = vp.querySelector('svg.pg-edge-labels');
    var order = Array.prototype.map.call(vp.children, function(c){
      var cls = c.className && c.className.baseVal !== undefined ? c.className.baseVal : String(c.className || '');
      return c.tagName.toLowerCase() + (cls ? '.' + cls.split(' ')[0] : '');
    });
    var plates = Array.prototype.map.call(vp.querySelectorAll('.pg-edge-label-bg'), function(bg){
      var g = bg.getBoundingClientRect();
      var buried = false;
      Array.prototype.forEach.call(vp.querySelectorAll('.pg-node'), function(card){
        var c = card.getBoundingClientRect();
        if (g.left < c.right && g.right > c.left && g.top < c.bottom && g.bottom > c.top) buried = true;
      });
      var text = bg.parentNode.querySelector('.pg-edge-label');
      return { text: text ? text.textContent : '', buried: buried };
    });
    return {
      order: order,
      wireBeforeWorld: !!(wire && world && (wire.compareDocumentPosition(world) & 4)),
      worldBeforeLabels: !!(world && labels && (world.compareDocumentPosition(labels) & 4)),
      hasWire: !!wire, hasWorld: !!world, hasLabels: !!labels,
      plates: plates
    };
  })()`)

  assert(paint.hasWire && paint.hasWorld && paint.hasLabels,
    'a layer went missing: ' + paint.order.join(' -> '))
  assert(paint.wireBeforeWorld,
    'the wires no longer paint under the cards, so a wire crosses a title: ' + paint.order.join(' -> '))
  assert(paint.worldBeforeLabels,
    'the labels no longer paint over the cards, so a label can be buried again: ' + paint.order.join(' -> '))

  /* The check only means something if a plate really does land on a card in
   * this graph. If a future layout moves every label into open space, this
   * fails rather than going quietly green on a case that no longer exists. */
  const buried = paint.plates.filter((p) => p.buried)
  assert(buried.length > 0,
    'no label lands on a card any more, so this graph cannot prove the fix; plates: ' +
    paint.plates.map((p) => '"' + p.text + '"' + (p.buried ? ' ON CARD' : '')).join(', '))
  assert(buried.every((p) => p.text.trim().length > 0),
    'a plate that lands on a card carries no text')
})

check('keyboard', 'n adds a step', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.key('n')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'node count after pressing n')
})

check('keyboard', 'The arrow keys cycle the selection and Escape closes the editor', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* `selectionId()` reads whichever kind of thing is selected. Counting only
   * `.pg-node` said "the reverse arrow selected nothing" the moment the
   * connections joined the same ring: one press left from the first step now
   * wraps to the last connection, which is a correct answer to a question the
   * helper was not asking. */
  await ctx.key('ArrowRight')
  const first = await ctx.selectionId()
  assert(first !== null, 'the arrow key selected nothing')
  await ctx.key('ArrowRight')
  const second = await ctx.selectionId()
  assert(second !== null && second !== first, 'the second press did not move on from the first')
  /* Back the other way, so the reverse binding is not dead. The ring wraps, so
   * one press right from nothing lands on the first item and one press left
   * from there lands on the last — the pair is an inverse, not a return. */
  await ctx.key('ArrowLeft')
  const back = await ctx.selectionId()
  assertEqual(back, first, 'the reverse arrow did not undo the press that just moved forward')
  await ctx.key('Escape')
  await ctx.sleep(200)
  assert((await ctx.calls()).indexOf('close') >= 0, 'Escape never told the host to close')
})

check('keyboard', 'the arrows reach a connection, which the pointer could always do', async (ctx) => {
  /* A connection is selectable, editable and deletable — with a pointer. The
   * arrow keys walked the steps only, so none of that existed on a keyboard,
   * and a screen reader heard six steps and no connections at all. Measured
   * before this: ten ArrowRight presses, zero edges selected at every step.
   *
   * The order is the steps and then the connections, so the first connection
   * is one press past the last step. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const steps = await ctx.count('.pg-node')
  const edges = await ctx.count('.pg-edge')
  assert(steps > 0 && edges > 0, `the fixture is empty: ${steps} steps, ${edges} connections`)

  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  const idle = await ctx.selectionId()
  assertEqual(idle, null, 'something was already selected before any arrow was pressed')

  for (let i = 0; i < steps; i += 1) await ctx.key('ArrowRight')
  const lastStep = await ctx.selectionId()
  assert(lastStep !== null && lastStep.indexOf('pg-opt-') === 0, `after ${steps} presses the caret is on ${lastStep}`)

  await ctx.key('ArrowRight')
  const onEdge = await ctx.evaluate(`(function(){
    var id = document.querySelector('.pg-root').getAttribute('aria-activedescendant');
    var el = id ? document.getElementById(id) : null;
    return JSON.stringify({
      id: id,
      tag: el ? el.tagName : null,
      role: el ? el.getAttribute('role') : null,
      selected: el ? el.getAttribute('aria-selected') : null,
      name: el ? el.getAttribute('aria-label') : null,
      nodesPicked: document.querySelectorAll('.pg-node[aria-selected="true"]').length
    });
  })()`)
  const edge = JSON.parse(onEdge)
  assert(edge.tag === 'g', `one press past the last step landed on a <${edge.tag}>, not a connection`)
  assertEqual(edge.role, 'option', 'the connection is not exposed as an option')
  assertEqual(edge.selected, 'true', 'the connection is not marked selected')
  assertEqual(edge.nodesPicked, 0, 'a step is still selected while the caret is on a connection')

  /* A connection has no text of its own — it is a line between two cards — so
   * a name is the only thing that makes it readable, and the two ends are the
   * only honest way to say which one it is. */
  assert(typeof edge.name === 'string' && edge.name.length > 8, `the connection has no name ("${edge.name}")`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(edge.name), `the connection's name still carries a placeholder: ${edge.name}`)

  /* The pane is the point of selecting it, and it used to be headed "Node
   * details" while a connection was in it. */
  const title = await ctx.text('.pg-insp-title')
  assert(title !== null && title.indexOf('Node') < 0, `a selected connection is headed "${title}"`)
  const fields = await ctx.count('.pg-insp-select, .pg-insp-input')
  assert(fields > 0, 'a selected connection offers nothing to edit')

  /* And it can be deleted, which is what a selection is for. */
  const before = await ctx.count('.pg-edge')
  await ctx.key('Delete')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-edge'), before - 1, 'connection count after pressing Delete')
  assertEqual(await ctx.selectionId(), null, 'the connection is still selected after being deleted')
})

check('keyboard', 'the canvas tells a screen reader which step the arrows are on', async (ctx) => {
  /* The canvas is one focus stop and the arrow keys move between steps, which
   * makes it a composite widget: the helper attribute that names the current
   * child is the only way a screen reader can hear those presses at all.
   * Measured in the accessibility tree before this was wired, the group was
   * `focusable=true focused=true` with no activedescendant, the cards carried
   * no ids, and there was no live region anywhere in the client — so every
   * arrow press was silent and the selection could only be discovered by
   * reading the whole list again.
   *
   * The name each card reports is the other half. It used to be the bare
   * title, so a screen reader got "Check the rig, not the app" and nothing
   * else — it could not tell a task from a human gate, or a finished step from
   * one the run never reached, though the card paints all three. */
  await ctx.open('view=canvas&graph=monkey-testing&layout=raw')
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)

  /* Nothing is selected on load, so a pointer would name a step nobody chose. */
  const idle = await ctx.axActive()
  assert(idle.focused, 'the canvas was not the focused element, so the reading below is meaningless')
  assert(!idle.present, `an untouched canvas already pointed at ${idle.name}`)

  await ctx.key('ArrowRight')
  await ctx.sleep(160)
  const first = await ctx.axActive()
  assert(first.present, 'one arrow press, and the accessibility tree still names no step')
  assertEqual(first.role, 'option', `the current step was exposed as a ${first.role}, not an option`)

  /* And the list those options live in says what it holds. A listbox with no
   * name is announced as "list box" and nothing more, which is indistinguishable
   * from any other list on the page. */
  assert(first.list !== null, 'the steps are not exposed as a list at all')
  assert(first.list.name.length > 3, `the list of steps has no name ("${first.list.name}")`)
  assert(/\d/.test(first.list.name), `the list name does not say how many steps there are ("${first.list.name}")`)
  assert(first.list.options > 1, `the list holds ${first.list.options} option(s)`)

  /* The name has to carry the three things the card paints: its kind, its
   * title and where the run has got to. The title is the card's own text, so
   * the assertion cannot drift from whatever fixture this graph carries. */
  const card = await ctx.evaluate(`(function(){
    var el = document.querySelector('[data-node-id="' + document.querySelector('.pg-root').getAttribute('aria-activedescendant').replace('pg-opt-', '') + '"]');
    if (!el) return null;
    return JSON.stringify({
      title: el.querySelector('.pg-node-title').textContent.trim(),
      kind: el.querySelector('.pg-node-kind').textContent.trim(),
      /* The foot is three spans — a dot, the state, and the id — and
         textContent runs them together into "Donepreflight". The state is the
         second one; reading the whole row would compare the id against the
         name and call a correct label wrong. */
      state: el.querySelectorAll('.pg-node-foot > span')[1].textContent.trim(),
      id: el.getAttribute('data-node-id')
    });
  })()`)
  const parts = JSON.parse(card)
  assert(first.name.indexOf(parts.title) >= 0, `the step is called "${first.name}" and does not contain its title "${parts.title}"`)
  assert(first.name.indexOf(parts.kind) >= 0, `"${first.name}" does not say what kind of step it is ("${parts.kind}")`)
  assert(first.name.indexOf(parts.state) >= 0,
    `"${first.name}" does not say where the run got to ("${parts.state}")`)
  assert(first.name.indexOf(parts.id) < 0, `"${first.name}" reads the internal id aloud`)

  /* And it moves with the selection, which is the whole point. */
  await ctx.key('ArrowRight')
  await ctx.sleep(160)
  const second = await ctx.axActive()
  assert(second.present, 'the second arrow press dropped the pointer')
  assert(second.name !== first.name, `the arrow moved from "${first.name}" back to itself`)

  /* With nothing selected it must stop naming anything. A pointer left behind
   * claims a step is current after the reader let it go, which is worse than
   * naming none: the arrow keys then appear to do nothing. */
  const spot = await ctx.emptyPoint()
  await ctx.clickAt(spot.x, spot.y)
  await ctx.sleep(200)
  const cleared = await ctx.evaluate(
    `document.querySelector('.pg-root').getAttribute('aria-activedescendant')`
  )
  assertEqual(cleared, null, 'the pointer still names a step after the selection was dropped')
  const after = await ctx.axActive()
  assert(!after.present, 'the pointer was cleared in the DOM but survived in the tree')
})

check('toolbar', 'the review decision sits beside the sentence that explains it', async (ctx) => {
  /* The two answers to a review lived at the far end of the toolbar while the
   * question lived in the band above it. Measured at 1280: the note box ended
   * at x=1172 on one row and `approve` began at x=1172 on the next, so a person
   * answering a review crossed the window to press a button that answered a
   * sentence typed somewhere else. They now share a row. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')

  const geometry = await ctx.evaluate(`(function(){
    function box(sel){
      var el = document.querySelector(sel);
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return {x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height), right:Math.round(r.right)};
    }
    return JSON.stringify({
      band: box('.pg-review'),
      text: box('.pg-review-text'),
      note: box('[data-pg="review-note"]'),
      ask: box('.pg-review-ask'),
      askText: (document.querySelector('.pg-review-ask') || {}).textContent || '',
      noteLabel: document.querySelector('[data-pg="review-note"]').getAttribute('aria-label'),
      askBeforeNote: function(){
        var ask = document.querySelector('.pg-review-ask');
        var note = document.querySelector('[data-pg="review-note"]');
        if (!ask || !note) return false;
        return !!(ask.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING);
      }(),
      approve: box('[data-pg="approve"]'),
      keep: box('[data-pg="keep-planning"]'),
      bar: box('.pg-bar'),
      insideBand: document.querySelectorAll('.pg-review [data-pg="approve"]').length
        + document.querySelectorAll('.pg-review [data-pg="keep-planning"]').length,
      inBar: document.querySelectorAll('.pg-bar [data-pg="approve"]').length
        + document.querySelectorAll('.pg-bar [data-pg="keep-planning"]').length,
      chips: Array.prototype.map.call(document.querySelectorAll('.pg-chip'), function(e){return e.textContent.trim()}),
      bandText: (document.querySelector('.pg-review') || {}).textContent || ''
    });
  })()`)
  const g = JSON.parse(geometry)

  assert(g.band !== null, 'a plan in review lost its review band')
  assert(g.approve !== null, 'a plan in review offers no approve')
  assert(g.keep !== null, 'a plan in review offers no keep-planning')

  /* Both answers live in the band, and neither survives in the toolbar. */
  assertEqual(g.insideBand, 2, 'the two answers are not both inside the review band')
  assertEqual(g.inBar, 0, 'a review answer is still in the toolbar, a row below its question')

  /* Same row: the vertical centre of each button is inside the band, and the
     note box sits on that same line. A row apart would put approve below the
     fold of a 47px band. */
  const mid = (b) => b.y + b.h / 2
  assert(Math.abs(mid(g.approve) - mid(g.note)) <= 2, `approve is on a different line from the note (${mid(g.approve)} vs ${mid(g.note)})`)
  assert(Math.abs(mid(g.keep) - mid(g.note)) <= 2, 'keep-planning is on a different line from the note')
  assert(g.approve.right <= g.band.right + 1, 'approve spills out of the review band')

  /* The button never floats further from the sentence it answers than the
     band is wide: measured 1280, the gap is under 200px. This is the number
     that would have caught the old layout, where it was 900px and two rows. */
  const gap = g.approve.x - g.note.right
  assert(gap < 300, `approve is ${gap}px from the note box it answers`)

  /* `In review` is stated once, by the band's own heading, not twice. */
  assert(g.bandText.trim().length > 0, 'the review band says nothing')
  assertEqual(g.chips.indexOf('In review'), -1, 'the toolbar chip repeats the heading it sits under')

  /* The sentence that explains the decision is the widest thing in the band.
   * Measured before: the note box was 823px of bordered box and the sentence
   * 242px, so the box asked for an answer the question never gave. It is
   * `flex:0 1 340px` now and the text takes the rest — 705px of text beside a
   * 360px aside. An optional remark should not outrank the prompt for it. */
  assert(g.text !== null, 'the review band lost its sentence')
  assert(g.text.w > g.note.w * 1.5,
    `the note box (${g.note.w}px) is not an aside beside the sentence (${g.text.w}px)`)
  assert(g.note.w <= 380, `the note box takes ${g.note.w}px, more than the 340px it asks for`)
  /* And the aside still fits inside the band with the two answers. */
  assert(g.note.right <= g.keep.x + 1 || g.note.y > g.keep.y + g.keep.h,
    'the note box runs under the answers it is meant to sit beside')

  /* The prompt for the box used to live only in its placeholder, which is gone
   * the moment the first character arrives: the question stayed where nobody
   * could read it. It is a visible label now, on the box's own line, and it is
   * the same sentence the accessible name gives a screen reader — two names for
   * one thing would be its own defect. Measured at 1280 the label is 105px
   * wide and 16px tall beside a 360px box; at 449 they share a row and the band
   * is 123px rather than the 149px it would take with the label on its own. */
  assert(g.ask !== null, 'the note box has no visible label')
  assert(g.ask.w > 0 && g.ask.h > 0, 'the label is in the DOM but takes no space')
  assert(g.askText.trim() !== '', 'the label is empty')
  assertEqual(g.askText.trim(), g.noteLabel, 'the visible label and the accessible name say different things')
  assert(g.askBeforeNote, 'the label comes after the box it names')
  assert(Math.abs(mid(g.ask) - mid(g.note)) <= 2,
    `the label is not on the box it names (${mid(g.ask)} vs ${mid(g.note)})`)
})

check('keyboard', 'Tab moves focus out of the canvas instead of eating the key', async (ctx) => {
  /* This check exists because Tab used to be the selection key, and the canvas
   * root is the only tabbable element in the dialog: with the caret there, Tab
   * re-selected a card and focus never moved. Measured before the fix, 25
   * presses kept focus on the root, and the eight controls after it in DOM
   * order were reachable only by walking backwards. Tab belongs to the browser
   * and to people who cannot use a mouse. */
  await ctx.open('view=launcher&launcher=overlay')
  /* The goal row reads as a sentence until the Goal button asks for the two
   * fields, so the form the lap below walks has to be asked for first. */
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)

  const DESCRIBE = `(function(){
    var el = document.activeElement;
    if (!el || el === document.body) return 'BODY';
    var hook = el.getAttribute ? el.getAttribute('data-pg') : null;
    return el.className === 'pg-root' ? 'canvas' : (el.tagName + (hook ? '[' + hook + ']' : ''));
  })()`

  /* Walk one full lap and record where focus actually goes. The order is not
   * asserted, because the order is the DOM's business; what matters is that a
   * lap visits every control inside the dialog and comes back. */
  const stops = []
  for (let i = 0; i < 14; i += 1) {
    await ctx.key('Tab')
    stops.push(await ctx.evaluate(DESCRIBE))
  }
  assert(stops[0] !== 'canvas', `Tab left focus on the canvas (${stops[0]})`)

  const wanted = [
    'BUTTON[overlay-close]',
    'INPUT[frame-start]',
    'INPUT[frame-expected]',
    'BUTTON[frame-draft]',
    'BUTTON[add-node]',
    'BUTTON[more]',
    'BUTTON[refresh]',
    'BUTTON[legend-toggle]'
  ]
  const missed = wanted.filter((selector) => stops.indexOf(selector) < 0)
  assertEqual(missed.length, 0, `one lap of Tab never reached ${missed.join(', ')}`)
  /* Fit to view left the bar for the view menu, so it is not a top-level tab
   * stop any more. It still has `0`, which the keyboard group proves, and the
   * menu it moved into is reached here — so nothing lost its way in. */
  assert(stops.indexOf('BUTTON[fit]') < 0, 'a control that left the bar is still in the tab order')
  assert(stops.indexOf('canvas') >= 0, 'one lap of Tab never came back to the canvas')

  /* The canvas did not silently change its selection while Tab passed by. */
  assertEqual((await ctx.selectedIds()).length, 0, 'Tab changed the canvas selection')
})

check('keyboard', 'a press that takes its control away hands the focus back', async (ctx) => {
  /* Two presses remove the thing that was just pressed, and both dropped the
   * caret on `<body>`: measured at 1280x800, Delete emptied the selection that
   * the Delete button exists for, and Keep planning cleared the box its own
   * button waits on -- a disabled button cannot hold focus, so Chrome moved it
   * to the document. A keyboard user was left outside the editor, one Tab from
   * the top of the page, with no way back to where they were. */
  const focused = `(function(){
    var a = document.activeElement;
    if (!a || a === document.body) return 'body';
    return a.getAttribute('data-pg') || String(a.className || '').split(' ')[0] || a.tagName;
  })()`
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('.pg-node[data-node-id="smoke"]')
  await ctx.sleep(240)
  await ctx.click('[data-pg="more"]')
  assertEqual(await ctx.count('[data-pg="delete"]'), 1, 'a selected step offers no Delete to press')
  await ctx.focus('[data-pg="delete"]')
  await ctx.click('[data-pg="delete"]')
  await ctx.sleep(320)
  const afterDelete = await ctx.evaluate(focused)
  assertEqual(afterDelete, 'pg-root', `after Delete the caret sits on ${JSON.stringify(afterDelete)}`)
  /* The canvas keeps its keys: the next arrow moves between the steps that are
   * left instead of scrolling the page. */
  await ctx.key('ArrowDown')
  await ctx.sleep(200)
  assert((await ctx.selectedIds()).length > 0, 'the arrow key stopped working after Delete')
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.fill('[data-pg="review-note"]', 'Add a rollback line.')
  await ctx.sleep(200)
  await ctx.focus('[data-pg="keep-planning"]')
  await ctx.click('[data-pg="keep-planning"]')
  await ctx.sleep(420)
  const afterKeep = await ctx.evaluate(focused)
  assertEqual(afterKeep, 'review-note', `after Keep planning the caret sits on ${JSON.stringify(afterKeep)}`)
  assertEqual(await ctx.value('[data-pg="review-note"]'), '', 'the note stayed in the box the press emptied')
})

check('keyboard', 'a press that reveals a field puts the caret in it', async (ctx) => {
  /* The mirror of the press that takes its control away. Pressing `Edit goal`
   * swaps itself for `Done` in the same DOM slot, so focus stayed on the
   * button while two empty fields appeared beside it: measured, the caret sat
   * on `frame-close` with `frame-start` one Shift+Tab away. Hiding the legend
   * replaces the panel with a pill, a different element, so focus fell to
   * `<body>` -- measured -- and the only way back was to Tab from the top of
   * the page. */
  const focused = `(function(){
    var a = document.activeElement;
    if (!a || a === document.body) return 'body';
    return a.getAttribute('data-pg') || String(a.className || '').split(' ')[0] || a.tagName;
  })()`
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openGoal()
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-frame input'), 2, 'the goal fields did not open')
  const inField = await ctx.evaluate(focused)
  assertEqual(inField, 'frame-start', `Edit goal left the caret on ${JSON.stringify(inField)}`)
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* An earlier check may have left the legend hidden -- the place is stored --
   * so bring it up the honest way, through the pill, before hiding it again. */
  if (await ctx.count('[data-pg="legend-show"]')) {
    await ctx.click('[data-pg="legend-show"]')
    await ctx.sleep(260)
  }
  assertEqual(await ctx.count('.pg-legend'), 1, 'the legend is not on screen to hide')
  await ctx.click('[data-pg="more"]')
  await ctx.sleep(160)
  await ctx.click('[data-pg="legend-visibility"]')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-legend'), 0, 'the legend stayed on screen')
  const afterHide = await ctx.evaluate(focused)
  assertEqual(afterHide, 'legend-show', `hiding the legend left the caret on ${JSON.stringify(afterHide)}`)
  /* And the pill that now holds the caret can be pressed from the keyboard,
   * which is the whole point of handing it over. */
  await ctx.key('Enter')
  await ctx.sleep(300)
  assertEqual(await ctx.count('.pg-legend'), 1, 'Enter on the pill did not bring the legend back')
  const afterShow = await ctx.evaluate(focused)
  assertEqual(afterShow, 'legend-toggle', `bringing the legend back left the caret on ${JSON.stringify(afterShow)}`)
})

check('keyboard', 'the stacked sheet sits above the canvas instead of over it', async (ctx) => {
  /* This surface used to be an overlay: on a phone the sheet took the whole
   * body and the canvas behind it was `inert`, because a caret with nothing to
   * see under it is a lie. Measured at 390x844 before the change: a 409px step
   * covered all 676px of canvas, 267px of the sheet was empty background, and
   * the plan was invisible and untabbable at the same time.
   *
   * The two coherent shapes were "cover everything" and "cover nothing"; the
   * half-covered strip that looked obvious in a screenshot was measured and
   * rejected, because it leaves controls visible that `inert` forbids the
   * keyboard to reach. So the sheet became a sibling: it takes what its content
   * needs (capped so the canvas keeps 120px), the canvas keeps the rest, and
   * neither is ever inert.
   *
   * This check holds the layout to that promise at both stacked sizes and
   * proves the canvas is still a live tab stop after the change. */
  const geometry = `(function(){
    var vp = document.querySelector('.pg-viewport');
    var side = document.querySelector('.pg-side');
    var card = document.querySelector('.pg-node[aria-selected="true"]');
    var vb = vp.getBoundingClientRect();
    var sb = side.getBoundingClientRect();
    var cb = card ? card.getBoundingClientRect() : null;
    return {
      viewport: Math.round(vb.height),
      sheet: Math.round(sb.height),
      share: Math.max(0, Math.min(vb.bottom, sb.bottom) - Math.max(vb.top, sb.top)),
      inert: vp.hasAttribute('inert'),
      tabindex: document.querySelector('.pg-root').getAttribute('tabindex'),
      cardInside: cb ? (cb.left >= vb.left - 1 && cb.right <= vb.right + 1 &&
        cb.top >= vb.top - 1 && cb.bottom <= vb.bottom + 1) : null
    };
  })()`

  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.resize(900, 800)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(240)
  const sheet = await ctx.evaluate(geometry)
  assert(sheet.viewport >= 120, `the canvas got ${sheet.viewport}px, less than the 120px floor`)
  assert(sheet.share === 0, `the sheet still covers ${Math.round(sheet.share)}px of the canvas`)
  assert(!sheet.inert, 'the canvas is inert with nothing over it')
  assert(sheet.tabindex === '0', `the canvas root is not tabbable (${sheet.tabindex})`)
  assert(sheet.cardInside !== false, 'the step the sheet describes is outside the canvas strip')

  const DESCRIBE = `(function(){
    var el = document.activeElement;
    if (!el || el === document.body) return { el: 'BODY', inViewport: false };
    return { el: (el.getAttribute('data-pg') || el.className || el.tagName) + '',
             inViewport: !!(el.closest && el.closest('.pg-viewport')) };
  })()`
  const lap = async (n) => {
    const list = []
    for (let i = 0; i < n; i += 1) {
      await ctx.key('Tab')
      list.push(await ctx.evaluate(DESCRIBE))
    }
    return list
  }
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  const stops = await lap(14)
  assert(stops.some((stop) => /pane-close|TEXTAREA/.test(stop.el)),
    'the lap never reaches the sheet')
  assert(stops.some((stop) => stop.inViewport),
    `the lap never reaches the canvas (${stops.map((s) => s.el).join(', ')})`)

  await ctx.resize(390, 844)
  await ctx.sleep(220)
  const phone = await ctx.evaluate(geometry)
  assert(phone.viewport >= 120, `at 390 the canvas got ${phone.viewport}px`)
  assert(phone.share === 0, `at 390 the sheet covers ${Math.round(phone.share)}px of the canvas`)
  assert(!phone.inert, 'at 390 the canvas is inert with nothing over it')
  assert(phone.cardInside !== false, 'at 390 the card is outside the canvas strip')
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('keyboard', 'Tab never leaves the dialog while it is up', async (ctx) => {
  /* `aria-modal="true"` is a promise that the rest of the page is inert. It was
   * not: measured on the open overlay, nine presses of Tab put focus on
   * `document.body` and a tenth walked into the demo page behind the scrim, so
   * a keyboard user could operate a page they were told was unavailable. A
   * dialog that claims a trap and does not have one is worse than one that
   * never claimed it. Both ends wrap now. */
  await ctx.open('view=launcher&launcher=overlay&graph=monkey-testing')

  const INSIDE = `(function(){
    var el = document.activeElement;
    if (!el || el === document.body) return false;
    return !!(el.closest && el.closest('.pgx-dialog'));
  })()`

  /* Forward past the last control, which is where the leak was: twelve
   * focusable children, so the thirteenth Tab is the wrap. */
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  const leaked = []
  for (let i = 0; i < 15; i += 1) {
    await ctx.key('Tab')
    if (!(await ctx.evaluate(INSIDE))) leaked.push('Tab #' + (i + 1))
  }
  assertEqual(leaked.length, 0, `focus escaped the dialog on ${leaked.join(', ')}`)

  /* And backwards off the front, where a wrap is just as necessary. */
  const leakedBack = []
  for (let i = 0; i < 4; i += 1) {
    await ctx.key('Tab', { shift: true })
    if (!(await ctx.evaluate(INSIDE))) leakedBack.push('Shift+Tab #' + (i + 1))
  }
  assertEqual(leakedBack.length, 0, `focus escaped the dialog backwards on ${leakedBack.join(', ')}`)

  /* The trap must not have eaten anything else: Escape still closes, which is
   * the check that the handler skipped keys other than Tab.
   *
   * Escape is pressed from the canvas root on purpose. The lap above ends
   * wherever the DOM happens to leave focus, and after the toolbar lost two
   * controls that turned out to be a text field — where Escape is defined to
   * leave the field rather than close the editor. That behaviour is worth
   * pinning too, so it is pinned first, explicitly. */
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.evaluate(`document.querySelector('[data-pg="frame-start"]').focus(); 'ok'`)
  await ctx.key('Escape')
  await ctx.sleep(250)
  assertEqual(await ctx.count('.pgx-dialog'), 1, 'one Escape inside a text field closed the whole editor')
  const blurred = await ctx.evaluate(
    'document.activeElement.getAttribute(\'data-pg\') !== \'frame-start\' || document.activeElement.className === \'pg-root\''
  )
  assert(blurred, 'Escape inside a text field did not leave the field')

  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  await ctx.key('Escape')
  await ctx.sleep(400)
  assertEqual(await ctx.count('.pgx-dialog'), 0, 'Escape stopped closing the dialog once the trap was added')
})

check('keyboard', 'every stop on the tab ring shows where the focus is', async (ctx) => {
  /* The editor is keyboard-first — eleven shortcuts fire from the canvas root
   * alone — so the caret has to be visible wherever Tab leaves it. Measured
   * with focus emulation on, every button painted a 2px ring and the two
   * places a person actually types did not: the canvas root had no focus rule
   * at all, so the first tab stop of the whole editor was silent, and a text
   * field answered focus with a 1px border in the same token its resting state
   * already resolved to. A shortcut you cannot tell is armed is a shortcut you
   * cannot trust. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* Selecting a step opens the pane, and the pane is where a person actually
   * types: without it this route offers nine stops, most of them toolbar
   * buttons, and the fields a shortcut map is written for are not on screen. */
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(200)

  const rows = JSON.parse(await ctx.evaluate(`(function(){
    var root = document.querySelector('.pg-root');
    var all = [root].concat(Array.prototype.slice.call(
      root.querySelectorAll('button,input,textarea,[tabindex]')
    ));
    var out = [];
    for (var i = 0; i < all.length; i += 1) {
      var el = all[i];
      if (el !== root && (el.disabled || el.tabIndex < 0)) continue;
      el.focus();
      var paint = getComputedStyle(el);
      out.push({
        hook: el === root ? 'the canvas' : (el.getAttribute('data-pg') || el.tagName.toLowerCase()),
        focused: document.activeElement === el,
        visible: el.matches(':focus-visible'),
        ring: parseFloat(paint.outlineWidth) > 0 && paint.outlineStyle !== 'none'
      });
    }
    return JSON.stringify(out);
  })()`))

  assert(rows.length >= 10, `only ${rows.length} stops were found, so this measured almost nothing`)
  const silent = rows.filter((row) => !row.focused || !row.visible).map((row) => row.hook)
  assertEqual(silent.length, 0, `a stop never took the focus: ${silent.join(', ')}`)

  /* The ring itself, on every one of them — not merely "something changed".
   * The first version of this allowed any difference, and a text field whose
   * focus was a 1px border recolour passed it: the border changed colour by a
   * token that resolved close to its resting value, so it satisfied "changed"
   * while looking identical. A stop that does not draw the ring is a stop a
   * keyboard user has to guess at, so the ring is what gets required. */
  const bare = rows.filter((row) => !row.ring).map((row) => row.hook)
  assertEqual(bare.length, 0, `a stop draws no focus ring: ${bare.join(', ')}`)

  /* And it is one ring, not two looks: the canvas, the buttons and the fields
   * all answer with the same 2px brand outline, so focus reads as one system
   * rather than as whatever each control happened to inherit. */
  const outlines = JSON.parse(await ctx.evaluate(`(function(){
    var seen = {};
    var all = [document.querySelector('.pg-root')].concat(Array.prototype.slice.call(
      document.querySelectorAll('.pg-root button, .pg-root input, .pg-root textarea')
    ));
    for (var i = 0; i < all.length; i += 1) {
      var el = all[i];
      if (el.disabled) continue;
      el.focus();
      var cs = getComputedStyle(el);
      var key = cs.outlineWidth + ' ' + cs.outlineStyle;
      if (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) === 0) continue;
      seen[key] = (seen[key] || 0) + 1;
    }
    return JSON.stringify(seen);
  })()`))
  const widths = Object.keys(outlines)
  assert(widths.length >= 1, 'no control painted an outline at all')
  assert(
    widths.every((key) => /^2px solid$/.test(key)),
    `the ring is not one ring: ${JSON.stringify(outlines)}`
  )
})

check('keyboard', 'the right-click menu can be opened, walked and answered from the keyboard', async (ctx) => {
  /* Right-click is the only way to put a step at a chosen place and to change
   * a step's kind, so a menu only a pointer can open is a capability half the
   * people who own the editor cannot reach. Measured before this was fixed:
   * Shift+F10 and the ContextMenu key both left the menu closed, and a
   * pointer-opened menu left focus on the canvas, so the arrows walked the
   * graph BEHIND the open menu. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')

  const menus = () => ctx.evaluate(`document.querySelectorAll('.pg-ctx').length`)
  const activeHook = () => ctx.evaluate(`(function(){
    var a = document.activeElement;
    return a && a.getAttribute('data-pg') ? a.getAttribute('data-pg') : (a ? a.tagName : 'none');
  })()`)
  const inMenu = () => ctx.evaluate(`!!(document.activeElement && document.activeElement.closest('.pg-ctx'))`)

  await ctx.focus('.pg-root')
  await ctx.key('F10', { shift: true })
  assertEqual(await menus(), 1, 'Shift+F10 did not open the menu')
  assertEqual(await inMenu(), true, 'the menu opened without taking the caret, so the keyboard cannot use it')
  assertEqual(await activeHook(), 'ctx-task', 'the caret did not land on the first choice')

  /* The selection behind the menu, recorded before the walk so the walk can
   * be shown not to have moved it. A node says it is selected with
   * `aria-selected`, which is also what a screen reader reads — there is no
   * `--selected` class on a card. */
  const nodeSelected = () => ctx.evaluate(`(function(){
    var n = document.querySelector('.pg-node[aria-selected="true"]');
    return n ? n.getAttribute('data-node-id') : 'none';
  })()`)
  const behind = await nodeSelected()

  /* Walk it, including both ends. A menu whose arrows stop at the last row, or
   * skip the first when going up, is a menu people stop trusting. */
  const walk = []
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'End', 'Home', 'ArrowUp']) {
    await ctx.key(key)
    walk.push(`${key}->${await activeHook()}`)
  }
  assertEqual(
    walk.join(','),
    'ArrowDown->ctx-check,ArrowDown->ctx-decide,ArrowUp->ctx-check,End->ctx-human,Home->ctx-task,ArrowUp->ctx-human',
    'the arrows do not walk the menu the way a menu walks'
  )

  /* The graph behind it must not have moved while the menu held the caret:
   * this is the defect that was measured — ArrowDown in the open menu cycled
   * the selection instead of the menu. */
  assertEqual(await nodeSelected(), behind, 'the menu moved the selection behind it')

  /* Enter answers whichever choice the caret is on, so walk back to the first
   * one first: this presses Home, and then presses Enter on a known row.
   * Measured while writing this: leaving the caret where the walk ended added a
   * HUMAN step, which is the right behaviour and the wrong assertion. */
  await ctx.key('Home')
  assertEqual(await activeHook(), 'ctx-task', 'Home did not return to the first choice')

  /* Enter answers it: the step is really added, and the plan is really dirty. */
  const before = await ctx.count('.pg-node')
  await ctx.key('Enter', { text: '\r' })
  assertEqual(await menus(), 0, 'Enter left the menu open')
  const after = await ctx.count('.pg-node')
  assertEqual(after, before + 1, `Enter added ${after - before} steps, not one`)
  assert(
    /Unsaved|unsaved/i.test(await ctx.text('.pg-bar-meta')),
    'the step was added without the plan being marked as changed'
  )
  /* A step's id derives from its name and its name now comes from the
   * dictionary, so pinning the literal slug "task" tested the old default name
   * rather than the property here: that the step the menu added is the one that
   * ended up selected, and that the canvas agrees with the menu about it. */
  const added = await nodeSelected()
  assert(
    added !== 'none' && added !== behind,
    `the step the menu added is not the step now selected: still ${added}`
  )
  assertEqual(
    await ctx.evaluate(`document.querySelector('.pg-root').getAttribute('aria-activedescendant')`),
    'pg-opt-' + added,
    'the canvas and the menu disagree about which step is current'
  )

  /* Escape closes it and hands the canvas back, rather than throwing the caret
   * off the editor entirely. */
  await ctx.focus('.pg-root')
  await ctx.key('F10', { shift: true })
  assertEqual(await menus(), 1, 'the menu did not reopen')
  await ctx.key('Escape')
  assertEqual(await menus(), 0, 'Escape did not close the menu')
  assertEqual(
    await ctx.evaluate(`document.activeElement === document.querySelector('.pg-root')`),
    true,
    'Escape closed the menu and left the caret nowhere, so every shortcut went dead'
  )

  /* The dedicated key spells the same gesture, and it is not a synonym for
   * "open the menu and forget the caret". */
  await ctx.key('ContextMenu')
  assertEqual(await menus(), 1, 'the ContextMenu key did not open the menu')
  assertEqual(await inMenu(), true, 'the ContextMenu key opened a menu nobody can reach')
  await ctx.key('Escape')
})

check('keyboard', 'Ctrl+Z takes back an added step', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.key('n')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'n did not add a step')
  /* Adding a step puts the caret in its instruction box on purpose — you just
   * named a step, so type what it does. Inside a text box Ctrl+Z is the
   * browser's text undo, not the plan's, so leave the box first. */
  await ctx.key('Escape')
  /* Escape leaves the box AND hands the keyboard back to the canvas. Landing
   * on the document body would leave the root's handler deaf: the body is
   * outside it, so every later shortcut would be ignored. */
  const focused = await ctx.evaluate(`(function(){
    var el = document.activeElement;
    if (!el) return 'none';
    return el.className === 'pg-root' ? 'canvas' : el.tagName;
  })()`)
  assertEqual(focused, 'canvas', `Escape did not hand focus back to the canvas (focus is on ${focused})`)
  await ctx.key('z', { ctrl: true })
  assertEqual(await ctx.count('.pg-node'), before, 'node count after Ctrl+Z')
})

check('keyboard', 'Control+key while typing does not fire a shortcut', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  const before = await ctx.count('.pg-node')
  const point = await ctx.centre('#pg-node-triage-instruction')
  await ctx.clickAt(point.x, point.y)
  await ctx.key('n')
  assertEqual(await ctx.count('.pg-node'), before, 'typing "n" in a text box added a step')
})

check('keyboard', 'the step pane can be put down without leaving the editor', async (ctx) => {
  /* The pane takes 300px out of a 1280px canvas, and only a pointer could give
   * it back, by pressing the empty background. Measured before this: there was
   * no control that dismissed it, and Escape from inside it closed the editor
   * instead — the wrong reading of the key, on the one route where the pane is
   * the whole page. */
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  assertEqual(await ctx.count('.pg-side'), 1, 'the step route opened without a pane')
  await ctx.click('[data-pg="pane-close"]')
  await ctx.sleep(180)
  assertEqual(await ctx.count('.pg-side'), 0, 'the pane has no control that closes it')

  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.focus('.pg-root')
  const wide = await ctx.evaluate(`document.querySelector('.pg-viewport').getBoundingClientRect().width`)
  await ctx.key('ArrowDown')
  assertEqual(await ctx.count('.pg-side'), 1, 'the arrow keys did not pick a step')
  const narrow = await ctx.evaluate(`document.querySelector('.pg-viewport').getBoundingClientRect().width`)
  assert(narrow < wide, `the pane took no width at all (${wide} -> ${narrow})`)
  await ctx.focus('[data-pg="pane-close"]')
  await ctx.key('Escape')
  await ctx.sleep(180)
  assertEqual(await ctx.count('.pg-side'), 0, 'Escape inside the pane left it open')
  assertEqual((await ctx.selectedIds()).length, 0, 'Escape left the step selected')
  const back = await ctx.evaluate(`document.querySelector('.pg-viewport').getBoundingClientRect().width`)
  assertEqual(Math.round(back), Math.round(wide), 'the canvas did not get its width back')
  await ctx.focus('.pg-root')
  await ctx.key('ArrowDown')
  assertEqual(await ctx.count('.pg-side'), 1, 'there is no way back to a step that was put down')
})

check('keyboard', 'Delete removes the selected step', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.click('.pg-node[data-node-id="smoke"]')
  const before = await ctx.count('.pg-node')
  await ctx.key('Delete')
  assertEqual(await ctx.count('.pg-node'), before - 1, 'node count after pressing Delete')
})

check('keyboard', 'plus and minus zoom, 0 fits', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const fitted = await ctx.transform('.pg-world')
  await ctx.key('+')
  const zoomed = await ctx.transform('.pg-world')
  assert(zoomed !== fitted, 'the plus key did not zoom')
  await ctx.key('-')
  const back = await ctx.transform('.pg-world')
  assert(back !== zoomed, 'the minus key did not zoom back')
  await ctx.key('-')
  await ctx.key('0')
  assertEqual(await ctx.transform('.pg-world'), fitted, 'the 0 key did not fit the graph')
})

check('keyboard', 'Ctrl+Shift+Z puts back what Ctrl+Z took away', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const before = await ctx.count('.pg-node')
  await ctx.key('n')
  await ctx.key('Escape')
  await ctx.key('z', { ctrl: true })
  assertEqual(await ctx.count('.pg-node'), before, 'Ctrl+Z did not take the step back')
  /* Redo was only ever reached through the menu, so the shorthand the README
   * prints beside that menu entry had never been pressed. A documented key that
   * nothing has operated is a key that can be dead for a year. */
  await ctx.key('Z', { ctrl: true, shift: true })
  assertEqual(await ctx.count('.pg-node'), before + 1, 'Ctrl+Shift+Z did not put the step back')
})

check('keyboard', 'L lays the plan out in ranks', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const start = await ctx.nodePoint('stage')
  await ctx.drag(start, { x: start.x + 180, y: start.y + 150 })
  const moved = await ctx.box('.pg-node[data-node-id="stage"]')
  await ctx.key('l')
  await ctx.sleep(240)
  const tidy = await ctx.box('.pg-node[data-node-id="stage"]')
  assert(Math.abs(tidy.x - moved.x) > 8 || Math.abs(tidy.y - moved.y) > 8,
    'L left the dragged step exactly where the drag left it')
})

check('canvas', 'two fingers pinch the plan, and one finger still pans it', async (ctx) => {
  /* A phone user's first move on a canvas is a pinch. Measured at 390 with the
   * touch emulator: there was none. Two fingers started the pan session a second
   * time, so the plan crawled sideways while the distance between the fingers
   * was ignored, and the only way to zoom was the menu's two step buttons. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const scaleOf = (value) => Number(String(value).split('(')[1].split(',')[0])
  const fitted = scaleOf(await ctx.transform('.pg-world'))
  await ctx.evaluate(`(function(){
    var el = document.querySelector('.pg-viewport');
    function fire(type, id, x, y) {
      el.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', clientX: x, clientY: y,
        bubbles: true, cancelable: true, button: 0,
        buttons: type === 'pointerup' ? 0 : 1, isPrimary: id === 1
      }));
    }
    var cx = 195, cy = 420;
    fire('pointerdown', 1, cx - 30, cy);
    fire('pointerdown', 2, cx + 30, cy);
    [45, 60, 75, 90].forEach(function (half) {
      fire('pointermove', 1, cx - half, cy);
      fire('pointermove', 2, cx + half, cy);
    });
    fire('pointerup', 1, cx - 90, cy);
    fire('pointerup', 2, cx + 90, cy);
    return 'sent';
  })()`)
  await ctx.sleep(140)
  const zoomed = scaleOf(await ctx.transform('.pg-world'))
  assert(zoomed > fitted * 2, `a pinch did not zoom: ${fitted} stayed ${zoomed}`)
  /* Two fingers are a scale; one finger is still a pan, and the two must not
   * have swapped places. */
  const was = await ctx.transform('.pg-world')
  await ctx.evaluate(`(function(){
    var el = document.querySelector('.pg-viewport');
    function fire(type, x, y) {
      el.dispatchEvent(new PointerEvent(type, {
        pointerId: 7, pointerType: 'touch', clientX: x, clientY: y,
        bubbles: true, cancelable: true, button: 0,
        buttons: type === 'pointerup' ? 0 : 1, isPrimary: true
      }));
    }
    fire('pointerdown', 200, 400);
    fire('pointermove', 240, 440);
    fire('pointerup', 240, 440);
    return 'sent';
  })()`)
  await ctx.sleep(140)
  const now = await ctx.transform('.pg-world')
  assertEqual(scaleOf(now), scaleOf(was), 'one finger changed the scale instead of panning')
  assert(now !== was, 'one finger did not pan')
})

check('keyboard', 'the overflow menu behaves like the menu it claims to be', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* Measured first, because the role is a promise a screen reader repeats: the
   * menu said `role="menu"` and opening it left focus on the wrapper `<div>`,
   * so a keyboard could not reach a single item. `openMenu` clicks the button;
   * where focus lands afterwards is the whole question. */
  await ctx.openMenu()
  const landed = await ctx.evaluate(
    "(function(){var a=document.activeElement;return a?a.getAttribute('data-pg')||a.tagName.toLowerCase():'none'})()"
  )
  assert(
    landed !== 'none' && landed !== 'div' && landed !== 'body',
    `opening the menu left the caret on ${landed}, so no item could be reached`
  )
  const inside = await ctx.evaluate(
    "(function(){var m=document.querySelector('.pg-menu');return !!m && m.contains(document.activeElement)})()"
  )
  assert(inside, 'the caret was not inside the menu that had just opened')

  /* Escape closes the menu and hands the caret back to the button that opened
   * it. Closing the whole editor instead would be a destructive reading of an
   * ambiguous key, and leaving focus nowhere would strand a keyboard user. */
  await ctx.key('Escape')
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pg-menu'), 0, 'Escape did not close the menu')
  assertEqual(await ctx.count('.pg-root'), 1, 'Escape closed the whole editor, not just the menu')
  const returned = await ctx.evaluate(
    "(function(){var a=document.activeElement;return a?a.getAttribute('data-pg')||a.tagName.toLowerCase():'none'})()"
  )
  assertEqual(returned, 'more', `Escape did not give the caret back to the menu button (it is on ${returned})`)

  /* A press anywhere else closes it too. */
  await ctx.openMenu()
  const spot = await ctx.emptyPoint()
  await ctx.clickAt(spot.x, spot.y)
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pg-menu'), 0, 'a press on the canvas left the menu open')
})

check('keyboard', 'the arrows move through the menu, not the graph behind it', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* Measured, after the check above went green: focus was inside the menu, and
   * ArrowDown still stepped the canvas selection from the key listener on
   * `window` in the capture phase, which runs before anything bound to the
   * menu. The caret sat on Undo while a card lit up behind the popup. */
  await ctx.key('n')
  await ctx.sleep(220)
  /* Which node is selected, not how many. `cycleSelection` steps to the next
   * card and keeps the count at one, so counting agreed with a graph that was
   * being steered behind the menu. */
  const selectedBefore = (await ctx.selectedIds()).join(',')

  await ctx.openMenu()
  const enabled = await ctx.count('.pg-menu [role="menuitem"]:not([disabled])')
  assert(enabled >= 2, `only ${enabled} enabled item(s) in the menu, so there is nothing to move between`)
  const first = await ctx.focusedItem()
  await ctx.key('ArrowDown')
  await ctx.sleep(160)
  const second = await ctx.focusedItem()
  assert(second !== first, `ArrowDown left the caret on ${second}, the item it started on`)
  assert(
    (await ctx.count('.pg-menu')) === 1,
    'ArrowDown closed the menu instead of moving inside it'
  )
  assertEqual(
    (await ctx.selectedIds()).join(','),
    selectedBefore,
    'ArrowDown steered the canvas selection while the caret was inside the menu'
  )
  await ctx.key('ArrowUp')
  await ctx.sleep(160)
  assertEqual(await ctx.focusedItem(), first, 'ArrowUp did not come back to the item it left')

  /* The list wraps, because a menu of three items that stops at the ends
   * strands the caret on the last one for no reason a person can see. */
  await ctx.key('ArrowUp')
  await ctx.sleep(160)
  const wrapped = await ctx.focusedItem()
  const last = await ctx.evaluate(
    "(function(){var i=document.querySelectorAll('.pg-menu [role=\"menuitem\"]:not([disabled])');return i.length?i[i.length-1].getAttribute('data-pg'):'none'})()"
  )
  assertEqual(wrapped, last, `ArrowUp did not wrap to the last item (it went to ${wrapped})`)
})

check('keyboard', 'the menu reads in groups, and its stepper clears 24px', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* The menu was one list with no boundaries: Undo, which rewrites the plan's
   * history, sat directly above Fit to view, which changes only what you are
   * looking at, and the goal edit and auto-layout were mixed in between. Three
   * kinds of change in one column. It reads in groups now — history, then the
   * plan, then the view — and the 22px stepper buttons became 24px, the floor
   * every other control in this file meets. The phone keeps its own rule below
   * 560: the stepper goes, because a phone pinches the canvas instead. */
  const tokens = `(function(){
    var menu = document.querySelector('.pg-menu');
    if (!menu) return [];
    var out = [];
    Array.prototype.forEach.call(menu.children, function (child) {
      if (!child.getAttribute) { out.push('other'); return }
      var cls = child.getAttribute('class') || '';
      if (cls.indexOf('pg-menu-sep') >= 0) { out.push('sep'); return }
      out.push(child.getAttribute('data-pg') || (cls.indexOf('pg-menu-row') >= 0 ? 'zoom' : 'other'));
    });
    return out;
  })()`
  await ctx.openMenu()
  const order = await ctx.evaluate(tokens)
  assertEqual(
    order.join(','),
    'undo,redo,sep,goal-edit,sep,auto-layout,fit,zoom,legend-visibility',
    'the menu rows are not in the order the groups claim'
  )

  /* The stepper's buttons are 24px targets, not the 22px they were, on the
   * device that has a pointer. A phone keeps its own rule: it pinches the
   * canvas, so the row is hidden there and the groups still stand. */
  const wide = await ctx.evaluate(`(function(){
    function box(el){
      if (!el) return null;
      var b = el.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height) };
    }
    return {
      minus: box(document.querySelector('[data-pg="zoom-out"]')),
      plus: box(document.querySelector('[data-pg="zoom-in"]')),
      zoom: (document.querySelector('.pg-menu-zoom') || {}).textContent || ''
    };
  })()`)
  assert(wide.minus && wide.plus, 'the menu offers no zoom buttons at 1280')
  assert(
    wide.minus.w >= 24 && wide.minus.h >= 24,
    `the zoom-out button is ${wide.minus.w}x${wide.minus.h}, under the 24px floor`
  )
  assert(
    wide.plus.w >= 24 && wide.plus.h >= 24,
    `the zoom-in button is ${wide.plus.w}x${wide.plus.h}, under the 24px floor`
  )
  assert(
    /^\d+%$/.test(String(wide.zoom).trim()),
    `the zoom row does not state the zoom (${JSON.stringify(wide.zoom)})`
  )

  /* The menu paints eight buttons. A button inside role="menu" that carries
   * no item role is a control a reader never hears and the menu's own arrow
   * walk steps over — measured before this assertion existed, the menu
   * reported six items while painting eight, and ArrowDown went from Fit to
   * view straight to the legend, over both zoom buttons. */
  const roles = await ctx.evaluate(`(function(){
    var menu = document.querySelector('.pg-menu');
    var buttons = [].slice.call(menu.querySelectorAll('button'));
    return {
      painted: buttons.length,
      items: menu.querySelectorAll('[role="menuitem"]').length,
      missing: buttons.filter(function (b) {
        return b.getAttribute('role') !== 'menuitem';
      }).map(function (b) { return b.getAttribute('data-pg') })
    };
  })()`)
  assertEqual(
    roles.missing.join(','),
    '',
    'a control in the menu carries no item role: ' + roles.missing.join(', ')
  )
  assertEqual(roles.items, roles.painted, `the menu reports ${roles.items} items while painting ${roles.painted} buttons`)

  /* And the walk really visits them: one ArrowDown per painted item, then the
   * set that was stepped through has to be the set the menu offers. */
  const stepped = []
  for (let step = 0; step < roles.painted; step += 1) {
    await ctx.key('ArrowDown')
    stepped.push(
      await ctx.evaluate(`(function(){
        var a = document.activeElement;
        return a && a.getAttribute ? a.getAttribute('data-pg') : null;
      })()`)
    )
  }
  const reachable = await ctx.evaluate(`(function(){
    return [].slice.call(document.querySelectorAll('.pg-menu button:not([disabled])')).map(function (b) {
      return b.getAttribute('data-pg');
    });
  })()`)
  const skipped = reachable.filter((pg) => stepped.indexOf(pg) < 0)
  assertEqual(
    skipped.join(','),
    '',
    'the arrow keys stepped over ' + skipped.join(', ') + ' (walk: ' + stepped.join(',') + ')'
  )
  await ctx.key('Escape')
  await ctx.sleep(180)

  await ctx.resize(390, 844)
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openMenu()
  const phone = await ctx.evaluate(`(function(){
    var menu = document.querySelector('.pg-menu');
    if (!menu) return null;
    var seps = 0;
    Array.prototype.forEach.call(menu.children, function (child) {
      var cls = (child.getAttribute && child.getAttribute('class')) || '';
      if (cls.indexOf('pg-menu-sep') >= 0) seps += 1;
    });
    var row = document.querySelector('.pg-menu .pg-menu-row');
    var hidden = !row || row.getBoundingClientRect().height === 0;
    return { seps: seps, zoomHidden: hidden };
  })()`)
  assert(phone, 'the menu did not open on a phone')
  assertEqual(phone.seps, 2, `the menu on a phone drew ${phone.seps} separators instead of two`)
  assert(
    phone.zoomHidden === true,
    'the zoom row came back on a phone, where the canvas is pinched instead'
  )
  await ctx.resize(1280, 800)
})

check('keyboard', 'Ctrl+S saves without reaching for the toolbar', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* Focus is part of the gesture. A shortcut is a key pressed at whoever has
   * the keyboard, and the canvas only hears keys that reach its own root — so
   * the check puts the caret there, the way a person does by clicking the plan
   * once, instead of assuming the page hands it focus on its own. */
  const spot = await ctx.emptyPoint()
  await ctx.clickAt(spot.x, spot.y)
  const focused = await ctx.evaluate(
    "(function(){var el=document.activeElement;return el&&el.className==='pg-root'?'canvas':(el?el.tagName:'none')})()"
  )
  assertEqual(focused, 'canvas', `the canvas did not take the keyboard (focus is on ${focused})`)
  /* The click that took the keyboard also cleared nothing, but a click is not
   * a save: clear the log AFTER it, so the only thing that can put "save" in it
   * is the shortcut under test. */
  await ctx.clearCalls()
  await ctx.clearHostCalls()
  await ctx.key('s', { ctrl: true })
  await ctx.sleep(220)
  /* Asserted on the canvas's own record rather than the host's: the demo's save
   * handler is a stub, and a stub that resolves is not proof a key was heard.
   * The canvas records `save` the moment its own handler runs. */
  const seen = await ctx.calls()
  assert(seen.indexOf('save') >= 0, `Ctrl+S never reached the canvas (recorded: ${seen.join(', ') || 'nothing'})`)
})

check('toolbar', 'a first draft prints no revision number, and a redraft does', async (ctx) => {
  /* "Revision 1" is the number every plan starts at, so on a brand-new plan it
   * is words that tell nobody anything. On a plan the agent has reworked, the
   * same line is the fact that says so, so only the first draft is silent. */
  await ctx.open('view=canvas&graph=blank&layout=raw')
  const first = await ctx.text('.pg-bar-meta')
  assert(!/revision/i.test(first), `the first draft still prints a revision (meta: ${first})`)
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const redraft = await ctx.text('.pg-bar-meta')
  assert(/revision/i.test(redraft), `a redraft does not say which revision it is (meta: ${redraft})`)
})

check('layout', 'nothing selected leaves the canvas the whole window', async (ctx) => {
  /* The pane used to be a fixed 336px column painted whether or not it had
   * anything in it: with nothing selected it held one grey line, and the
   * canvas paid for that line with 23% of the window. Measured at 1280px
   * before the fix, `.pg-viewport` was 1103px wide and the plan fitted five of
   * its six cards; after it, the viewport is the full 1280px and all six fit.
   * The assertion is the pane's absence plus the width it handed back, because
   * "no pane" on its own would also be true of a window too narrow to mount
   * one. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.resize(1280, 800)
  assertEqual(await ctx.count('.pg-side'), 0, 'the empty pane is still taking a column')
  const roomy = await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport');
    var root = document.querySelector('.pg-root');
    if (!view || !root) return null;
    return { vp: Math.round(view.getBoundingClientRect().width), root: Math.round(root.getBoundingClientRect().width) };
  })()`)
  assert(roomy && roomy.vp >= roomy.root - 2, `the canvas is ${roomy && roomy.vp}px of a ${roomy && roomy.root}px window`)

  /* Picking a card is what earns the pane — and picking one must not re-scale
   * the plan under the pointer, which is what a viewport-observer fit did: the
   * first click on this fixture dropped the world from 0.7228 to 0.55. */
  const scale = () => ctx.evaluate(`(function(){
    var w = document.querySelector('.pg-world');
    if (!w) return null;
    var s = String(w.style.transform || '');
    var i = s.indexOf('scale(');
    if (i < 0) return null;
    var rest = s.slice(i + 6);
    var close = rest.indexOf(')');
    return Number(close < 0 ? rest : rest.slice(0, close));
  })()`)
  const before = await scale()
  /* A scale the helper failed to read compares equal to another one it failed
   * to read, so this guard first asserts the read itself worked. That is not
   * hypothetical: the first version of this helper parsed the transform with a
   * regex inside a template literal, returned null twice, and reported green
   * while the defect it was written for was live. */
  assert(typeof before === 'number' && before > 0, `could not read the plan's scale: ${before}`)
  const point = await ctx.nodePoint('stage')
  await ctx.clickAt(point.x, point.y)
  assertEqual(await ctx.count('.pg-side'), 1, 'picking a card did not open the pane')
  assert(await ctx.count('.pg-side .pg-insp') === 1, 'the pane opened empty')
  /* Settle before reading the scale back. A fit that runs late is exactly the
   * bug this guards, and an immediate read would have passed while the defect
   * was still live — proved red by re-observing the viewport, which left this
   * assertion green until the wait was added. */
  await ctx.sleep(400)
  const after = await scale()
  assertEqual(after, before, `picking a card re-fitted the whole plan under the pointer (${before} -> ${after})`)
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('canvas', 'picking a step the pane would cover moves it into view', async (ctx) => {
  /* The pane mounts because a card was picked, and it takes its width out of the
   * viewport in the same frame, so the plan in front of the reader was fitted to
   * a wider canvas than the one left behind. Measured before this pans: the
   * selected card spanned 1155..1324 in a 1263px viewport, 61px of it behind the
   * pane, and the release-gate fixture lost 23px of the card it had just shown. */
  await ctx.open('view=canvas&graph=release-gate')
  const plain = await ctx.evaluate(`(function(){
    var w = document.querySelector('.pg-world');
    var m = w ? getComputedStyle(w).transform : '';
    return m && m.indexOf('matrix') === 0 ? parseFloat(m.slice(7).split(',')[0]) : null;
  })()`)
  assert(typeof plain === 'number' && plain > 0, 'the canvas route has no scale to compare against')
  await ctx.open('view=node&graph=release-gate&node=smoke')
  const read = `(function(){
    var v = document.querySelector('.pg-viewport');
    var card = document.querySelector('.pg-node[aria-selected="true"]');
    var w = document.querySelector('.pg-world');
    if (!v || !card || !w) return null;
    var box = v.getBoundingClientRect();
    var r = card.getBoundingClientRect();
    var m = getComputedStyle(w).transform;
    return {
      id: card.getAttribute('data-node-id'),
      k: m && m.indexOf('matrix') === 0 ? parseFloat(m.slice(7).split(',')[0]) : null,
      left: Math.round(r.left),
      right: Math.round(r.right),
      viewportLeft: Math.round(box.left),
      viewportRight: Math.round(box.right)
    };
  })()`
  let seen = null
  for (let attempt = 0; attempt < 12; attempt += 1) {
    seen = await ctx.evaluate(read)
    if (seen && seen.right <= seen.viewportRight - 20 && seen.left >= seen.viewportLeft + 20) break
    await ctx.sleep(80)
  }
  assert(seen !== null, 'the pane route mounted no picked card at all')
  assertEqual(seen.id, 'smoke', 'the pane opened on a step nobody picked')
  assert(
    seen.left >= seen.viewportLeft + 20,
    `the step the reader picked starts at ${seen.left}, the canvas at ${seen.viewportLeft}`
  )
  assert(
    seen.right <= seen.viewportRight - 20,
    `the step the reader picked ends at ${seen.right}, the canvas at ${seen.viewportRight}`
  )
  assert(
    seen.k !== null && Math.abs(seen.k - plain) < 0.005,
    `showing the picked step rescaled the plan: ${plain} -> ${seen.k}`
  )
})

check('canvas', 'Double-clicking a step opens it in the pane', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* Nothing selected first, so the pane is empty and cannot already be showing
   * the answer. */
  const empty = await ctx.emptyPoint()
  await ctx.clickAt(empty.x, empty.y)
  assertEqual(await ctx.count('.pg-side .pg-insp'), 0, 'the pane was already open before the double-click')
  const point = await ctx.nodePoint('smoke')
  await ctx.doubleClickAt(point.x, point.y)
  assertEqual(await ctx.count('.pg-side .pg-insp'), 1, 'double-clicking a step did not open the pane')
  const shown = await ctx.text('.pg-insp-now-name')
  assert(shown !== null && shown.length > 0, 'the pane opened with no step named in it')
  /* And it is that step, not merely some step. */
  const id = await ctx.evaluate(`(function(){
    var el = document.querySelector('.pg-node[data-node-id="smoke"]');
    return el ? el.getAttribute('data-node-id') : null;
  })()`)
  assertEqual(id, 'smoke', 'the fixture no longer has the step this check double-clicks')
})

/* ------------------------------------------------------------------ */
/* 4. the inspector                                                   */
/* ------------------------------------------------------------------ */

check('inspector', 'the pane folds with the same mark the legend folds with', async (ctx) => {
  /* One screen carried two disclosure idioms: the pane said `+` / `-` and the
   * legend said a triangle. The triangle is the one that reads as a fold, so
   * the pane uses it too, and both flip on the press. */
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  const folded = await ctx.text('.pg-insp-caret')
  await ctx.click('[data-pg="more-toggle"]')
  const unfolded = await ctx.text('.pg-insp-caret')
  await ctx.click('[data-pg="more-toggle"]')
  const refolded = await ctx.text('.pg-insp-caret')
  const ai = await ctx.text('.pg-insp-ai-caret')
  assertEqual(folded, '\u25b8', 'the closed mark in the pane')
  assertEqual(unfolded, '\u25be', 'the open mark in the pane')
  assertEqual(refolded, '\u25b8', 'the mark after folding it again')
  assertEqual(ai, '\u25b8', 'the AI disclosure in the same pane')
  await ctx.open('view=canvas&graph=monkey-testing')
  const legend = await ctx.text('[data-pg="legend-toggle"]')
  assertEqual(legend, folded, 'the legend mark, on the canvas')
})

check('inspector', 'the card stops repeating what the open fields already show', async (ctx) => {
  /* The card printed the acceptance sentence, the note and the tools, and the
   * fields right below it held the same four values in editable boxes. At
   * 1280 the sentence appeared twice, fifty pixels apart, and the reader had to
   * compare them to be sure they agreed. While the fields are open the card
   * keeps the identity row and the way out. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  const cardOpen = await ctx.count('.pg-insp-now-fact')
  const tall = await ctx.box('.pg-insp-now')
  assertEqual(cardOpen, 1, 'the facts the card prints while the fields are shut')
  await ctx.click('[data-pg="more-toggle"]')
  assertEqual(await ctx.count('.pg-insp-now-fact'), 0, 'the card still repeats the open fields')
  assertEqual(await ctx.count('.pg-insp-now-line'), 1, 'the card lost the name of the step as well')
  assertEqual(await ctx.count('[data-pg="pane-close"]'), 1, 'the way out went with the facts')
  const short = await ctx.box('.pg-insp-now')
  assert(short.height < tall.height - 20, `the card did not give the height back: ${tall.height} -> ${short.height}`)
  await ctx.click('[data-pg="more-toggle"]')
  assertEqual(await ctx.count('.pg-insp-now-fact'), 1, 'the facts did not come back when the fields closed')
})

check('inspector', 'the instruction writes on Control+Enter, and the box says so', async (ctx) => {
  /* The AI phrase box answered Control+Enter from the day it was written and
   * told nobody; the instruction box answered nothing. A person editing the one
   * field the pane exists for still had to reach for the mouse. */
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  assertEqual(await ctx.count('[data-pg="submit"]'), 0, 'Submit was offered before anything had changed')
  await ctx.fill('#pg-node-triage-instruction', 'Pressed the key, not the button.')
  assertEqual(
    await ctx.attribute('[data-pg="submit"]', 'aria-keyshortcuts'),
    'Control+Enter Meta+Enter',
    'the announcement on Submit'
  )
  assertEqual(
    await ctx.attribute('#pg-node-triage-instruction', 'aria-keyshortcuts'),
    'Control+Enter Meta+Enter',
    'the announcement on the box itself'
  )
  await ctx.key('Enter', { ctrl: true })
  await ctx.sleep(200)
  assertEqual(await ctx.count('[data-pg="submit"]'), 0, 'the keystroke wrote nothing, the row still offers it')
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(240)
  const doc = await ctx.lastCall('save')
  const node = doc && doc.nodes ? doc.nodes.find((entry) => entry.id === 'triage') : null
  assertEqual(node && node.instruction, 'Pressed the key, not the button.', 'the saved instruction')
})

check('inspector', 'Submit appears with the first keystroke and writes the instruction', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  const original = await ctx.value('#pg-node-triage-instruction')
  /* The pane used to show Revert and Submit permanently, both disabled, until
   * the first keystroke - two thirds of the action row was furniture. The
   * commit button now exists only when there is something to commit. */
  assertEqual(await ctx.count('[data-pg="submit"]'), 0, 'Submit was offered before anything had changed')
  assertEqual(await ctx.count('[data-pg="revert"]'), 0, 'Revert was offered with nothing to revert')
  const rowIdle = await ctx.evaluate(
    'document.querySelectorAll(\'.pg-insp-edit-actions\').length === 0'
  )
  assert(rowIdle, 'the action row was painted over a box nobody had touched')
  await ctx.fill('#pg-node-triage-instruction', 'Replace this sentence entirely.')
  const submitDisabled = await ctx.evaluate(
    'document.querySelector(\'[data-pg="submit"]\').disabled === false'
  )
  assert(submitDisabled, 'Submit did not appear, or stayed disabled, once the box held a change')
  await ctx.click('[data-pg="revert"]')
  assertEqual(await ctx.value('#pg-node-triage-instruction'), original, 'Revert did not restore the box')
  assertEqual(await ctx.count('[data-pg="submit"]'), 0, 'Submit outlived the change it was offering to write')
  await ctx.fill('#pg-node-triage-instruction', 'Replace this sentence entirely.')
  await ctx.click('[data-pg="submit"]')
  await ctx.sleep(160)
  assertEqual(await ctx.value('#pg-node-triage-instruction'), 'Replace this sentence entirely.',
    'Submit did not keep the new instruction')
  await ctx.click('[data-pg="save"]')
  await ctx.sleep(240)
  const doc = await ctx.lastCall('save')
  const node = doc && doc.nodes ? doc.nodes.find((entry) => entry.id === 'triage') : null
  assertEqual(node && node.instruction, 'Replace this sentence entirely.', 'the saved instruction')
})

check('inspector', 'a pane holding a sentence back keeps the plan decision waiting', async (ctx) => {
  /* Approving sends the document, not the boxes: the instruction box keeps its
   * text locally until it is committed, so a plan decision taken with the box
   * dirty would have dropped the sentence without a word. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  const before = await ctx.evaluate(
    'JSON.stringify({ disabled: document.querySelector(\'[data-pg="approve"]\').disabled, title: document.querySelector(\'[data-pg="approve"]\').title })'
  )
  const idle = JSON.parse(before)
  assertEqual(idle.disabled, false, 'Approve was disabled with nothing pending')
  assertEqual(idle.title, '', 'Approve carried a warning with nothing pending')
  await ctx.fill('#pg-node-brief-instruction', 'Only approve what the plan says.')
  await ctx.sleep(140)
  const held = JSON.parse(await ctx.evaluate(
    'JSON.stringify({ approve: document.querySelector(\'[data-pg="approve"]\').disabled, aria: document.querySelector(\'[data-pg="approve"]\').getAttribute(\'aria-disabled\'), keep: document.querySelector(\'[data-pg="keep-planning"]\').getAttribute(\'aria-disabled\'), title: document.querySelector(\'[data-pg="approve"]\').title })'
  ))
  /* It keeps `aria-disabled` rather than `disabled`, so the sentence can be
   * heard by a keyboard: a `disabled` button leaves the tab order, which made
   * the `title` the only copy of the reason. The press itself is refused, which
   * the commit group measures. */
  assertEqual(held.approve, false, 'the gate took Approve out of the tab order')
  assertEqual(held.aria, 'true', 'Approve is not announced as unavailable over an unwritten sentence')
  assertEqual(held.keep, 'true', 'Keep planning does not announce that the pane is holding a sentence back')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="keep-planning"]')
  await ctx.sleep(200)
  assertEqual((await ctx.calls()).indexOf('reject'), -1, 'Keep planning sent a plan back over an unsaved box')
  assert(
    (await ctx.text('.pg-banner')).indexOf('Save the step you are editing first.') >= 0,
    'the press did not say which box is holding the plan back'
  )
  assertEqual(held.title, 'Save the step you are editing first.',
    'the button did not say why it was waiting')
  await ctx.click('[data-pg="submit"]')
  await ctx.sleep(180)
  const released = JSON.parse(await ctx.evaluate(
    'JSON.stringify({ disabled: document.querySelector(\'[data-pg="approve"]\').disabled, aria: document.querySelector(\'[data-pg="approve"]\').getAttribute(\'aria-disabled\'), title: document.querySelector(\'[data-pg="approve"]\').title })'
  ))
  assertEqual(released.disabled, false, 'Approve stayed blocked after the box was committed')
  assertEqual(released.aria, null, 'the unavailable announcement outlived the text it was about')
  assertEqual(released.title, '', 'the warning outlived the text it was about')
})

check('inspector', 'a sentence typed in the pane survives leaving it, and the ways out refuse', async (ctx) => {
  /* The box keeps its text in the pane, and the pane unmounts on every
   * selection change. Measured before: type, select another step, come back,
   * and the document's sentence was there again — the typed one gone, with no
   * word said. The canvas now holds it and every exit that would drop it
   * refuses, which is the difference between a local edit box and a trap. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  const typed = 'a sentence the plan does not have'
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(240)
  await ctx.fill('.pg-insp textarea', typed)
  await ctx.sleep(160)
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(240)
  assertEqual(await ctx.value('.pg-insp textarea'), typed,
    'coming back to the step threw the typed sentence away')

  await ctx.click('[data-pg="pane-close"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-insp'), 1, 'the pane closed on the sentence it was holding')
  assert((await ctx.text('.pg-banner')).indexOf('Save the step you are editing first.') >= 0,
    `closing said nothing about the sentence: ${JSON.stringify(await ctx.text('.pg-banner'))}`)

  await ctx.click('[data-pg="refresh"]')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-node'), 6, 'Refresh threw the plan away under the sentence')
  assertEqual(await ctx.value('.pg-insp textarea'), typed, 'Refresh wiped the box it refused to reload over')

  await ctx.click('[data-pg="revert"]')
  await ctx.sleep(200)
  await ctx.click('[data-pg="pane-close"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-insp'), 0, 'the pane would not close once the sentence was put back')
})

check('inspector', 'Expand with AI sends the rough note and applies only the instruction', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  const titleBefore = await ctx.text('.pg-insp-now-name')
  await ctx.click('[data-pg="expand-toggle"]')
  const point = await ctx.centre('textarea[aria-label]')
  await ctx.clickAt(point.x, point.y)
  await ctx.fill('textarea[aria-label]', 'triage what came back')
  await ctx.click('[data-pg="expand-run"]')
  await ctx.sleep(260)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('expand') >= 0, 'Expand never reached the host')
  const input = await ctx.lastCall('expand')
  assertEqual(input && input.phrase, 'triage what came back', 'the phrase sent to the model')
  assertEqual(input && input.kind, 'check', 'the kind sent to the model')
  assertEqual(input && input.title, titleBefore, 'the title sent to the model')
  const written = await ctx.value('#pg-node-triage-instruction')
  assert(/Instruction written by the stub/.test(written || ''), `the reply was not applied: ${written}`)
  assertEqual(await ctx.text('.pg-insp-now-name'), titleBefore,
    'the AI reply renamed the step, which it must not be able to do')
})

check('inspector', 'Expand with AI refuses an empty note without calling the model', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  await ctx.click('[data-pg="expand-toggle"]')
  await ctx.click('[data-pg="expand-run"]')
  await ctx.sleep(200)
  assertEqual((await ctx.calls()).indexOf('expand'), -1, 'an empty note still called the model')
  const note = await ctx.text('.pg-insp-ai-error')
  assert(note, 'no note explained why nothing happened')
})

check('inspector', 'More reveals the remaining fields and a rename sticks to the card', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  assertEqual(await ctx.count('#pg-node-scope-title'), 0, 'the title field is open before it was asked for')
  await ctx.click('[data-pg="more-toggle"]')
  assert((await ctx.count('#pg-node-scope-title')) === 1, 'More did not reveal the other fields')
  await ctx.fillAndBlur('#pg-node-scope-title', 'Scope the run')
  await ctx.sleep(160)
  const card = await ctx.text('.pg-node[data-node-id="scope"] .pg-node-title')
  assertEqual(card, 'Scope the run', 'the card title after a rename')
})

check('keyboard', 'the legend can be moved without a pointer', async (ctx) => {
  /* Dragging the panel was the one move in the editor with no keyboard path:
   * the reach audit found `legend-grip` to be the only hook no Tab could
   * reach, and it was a <span> with no role and no key handler. Hiding the
   * legend answers "get it off my plan" but not "put it somewhere else", so
   * the panel could only be placed by a gesture. Measured with real key
   * events at 1280x800: ArrowLeft moves it 8px along x and ArrowUp 8px along
   * y, with the selection untouched — the arrows used to cycle the selection
   * even with the caret inside the panel. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  await ctx.click('[data-pg="legend-toggle"]')
  await ctx.sleep(240)

  const grip = await ctx.count('BUTTON[data-pg="legend-grip"]')
  assertEqual(grip, 1, 'the legend grip is not a button, so Tab cannot reach it')

  await ctx.focus('[data-pg="legend-grip"]')
  const before = await ctx.box('.pg-legend')
  const selected = (await ctx.selectedIds()).join(',')

  /* Shift is the coarse step, so one press moves far enough to be certain. */
  await ctx.key('ArrowLeft', { shift: true })
  await ctx.sleep(200)
  const left = await ctx.box('.pg-legend')
  assertEqual(Math.round(before.x - left.x), 40, 'Shift+ArrowLeft did not move the panel 40px left')
  assertEqual(Math.round(left.y), Math.round(before.y), 'ArrowLeft moved the panel vertically')

  await ctx.key('ArrowDown')
  await ctx.sleep(200)
  const down = await ctx.box('.pg-legend')
  assertEqual(Math.round(down.y - left.y), 8, 'ArrowDown did not move the panel 8px down')
  assertEqual(Math.round(down.x), Math.round(left.x), 'ArrowDown moved the panel horizontally')

  assertEqual((await ctx.selectedIds()).join(','), selected,
    'the arrows moved the selection while the caret was in the legend')

  /* The move is remembered the same way the drag remembers it. */
  const stored = await ctx.evaluate(`(function(){
    var raw = null;
    for (var i = 0; i < localStorage.length; i += 1) {
      var key = localStorage.key(i);
      if (key.indexOf('legend') < 0) continue;
      raw = localStorage.getItem(key);
    }
    return raw;
  })()`)
  assert(stored && /"x":\d+/.test(stored), 'the nudged place was not written down: ' + stored)
})

check('keyboard', 'Enter presses the control that has focus', async (ctx) => {
  /* The canvas root handles Enter to open the selected step in the pane, and
   * its handler is a prop on the root — so a key pressed on a focused button
   * bubbled into it and was swallowed. Measured with real key events before
   * the guard: Enter on `add-node` left the node count at 6 and fired no
   * click, while Space on the same button added the node; Enter on
   * `expand-toggle`, on `more`, and on every pane button did nothing. The
   * overflow menu items worked only because the `[role="menu"]` guard returns
   * before the Enter branch. Space was never the canvas's key, which is why
   * the defect could hide behind it. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')

  /* A button. */
  const nodes = await ctx.count('.pg-node')
  await ctx.focus('[data-pg="add-node"]')
  await ctx.key('Enter')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-node'), nodes + 1, 'Enter on Add node did not add a node')

  /* The overflow button. */
  await ctx.focus('[data-pg="more"]')
  await ctx.key('Enter')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-menu'), 1, 'Enter on the overflow button did not open the menu')
  await ctx.key('Escape')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-menu'), 0, 'Escape did not close the menu Enter opened')

  /* A disclosure inside the pane. */
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  const open = await ctx.count('.pg-insp-ai-body')
  await ctx.focus('[data-pg="expand-toggle"]')
  await ctx.key('Enter')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-insp-ai-body'), open + 1,
    'Enter on the pane disclosure did not reveal the box Enter is supposed to open')

  /* And the canvas still owns Enter when the root itself has focus. */
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(200)
  await ctx.focus('.pg-root')
  await ctx.key('Enter')
  await ctx.sleep(320)
  const title = await ctx.text('.pg-insp-now-name')
  assert(title !== null, 'Enter on the canvas root no longer opens the selected step')
})

check('inspector', 'a menu in the pane reads as a menu, in both panes', async (ctx) => {
  /* `appearance: none` is what makes a select match the text inputs beside it,
   * and it is also what erases the only mark that says "this opens a list".
   * Measured on the connection pane before this: the pane's one control was a
   * plain box reading "On failure", and the step pane's connect field the same
   * — nothing on screen said either was a menu. The arrow is a character in a
   * wrapper rather than a background image so it inherits the theme colour
   * instead of a baked-in one, and it must not eat the press meant for the
   * select underneath it. */
  const read = `(function(wrap){
    var w = document.querySelector(wrap);
    if (!w) return null;
    var s = w.querySelector('select');
    if (!s) return null;
    var after = getComputedStyle(w, '::after');
    var wr = w.getBoundingClientRect();
    var sr = s.getBoundingClientRect();
    return {
      content: after.content,
      pointerEvents: after.pointerEvents,
      wrapW: Math.round(wr.width),
      selectW: Math.round(sr.width),
      padRight: parseFloat(getComputedStyle(s).paddingRight)
    };
  })`;
  const judge = (menu, where) => {
    assert(menu, `the ${where} is not in a wrapper that can draw its arrow`)
    assert(
      typeof menu.content === 'string' && menu.content.indexOf('\u25be') >= 0,
      `the ${where} paints no arrow: ${menu.content}`
    )
    assertEqual(menu.pointerEvents, 'none', `the ${where}'s arrow would swallow the press`)
    assertEqual(menu.wrapW, menu.selectW, `the ${where}'s arrow sits outside the menu it belongs to`)
    assert(menu.padRight >= 20, `the ${where}'s label can run under its arrow: ${menu.padRight}px`)
  }

  /* the connection pane: one press past the last step puts the caret on a wire */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const steps = await ctx.count('.pg-node')
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  for (let i = 0; i < steps + 1; i += 1) await ctx.key('ArrowRight')
  const edgeId = await ctx.selectionId()
  assert(edgeId && edgeId.indexOf('pg-opt-') === 0, `the caret is on ${edgeId}, not a connection`)
  judge(
    await ctx.evaluate(read + '(' + JSON.stringify('.pg-insp-select-wrap') + ')'),
    'connection kind menu'
  )

  /* the step pane: the same mark on the connect menu */
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  judge(
    await ctx.evaluate(read + '(' + JSON.stringify('[data-pg="connect-to-wrap"]') + ')'),
    'connect menu'
  )
})

check('inspector', 'a connection can be made without dragging a port', async (ctx) => {
  /* The only way to draw an edge was to press a 12px dot on the right edge of
   * a card and drag it onto another card. That made the one gesture that
   * FINISHES a plan the only gesture with no keyboard path and no menu path:
   * a plan could be started, renamed, retyped and saved from the keyboard,
   * and could not be given its second step. The pane now offers the same move
   * as a picker, and it lists only the steps that are not already pointed at,
   * so the control cannot fail either. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const start = await ctx.count('.pg-edge')

  /* Nothing is selected, so there is no step to run the picker from. */
  assertEqual(await ctx.count('[data-pg="connect-to"]'), 0,
    'the pane offers a picker with no step selected')

  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('[data-pg="connect-to"]'), 1,
    'selecting a step did not offer a way to connect it')

  /* Not disabled — absent. A button that is painted dead from the moment the
   * step is selected takes the width of a real control and promises a press it
   * will refuse; the picker's own placeholder already says what is missing. */
  assertEqual(await ctx.count('[data-pg="connect-add"]'), 0,
    'Connect is painted before a target is picked')

  const offered = await ctx.evaluate(`(function(){
    var s = document.querySelector('[data-pg="connect-to"]');
    return Array.prototype.map.call(s.options, function(o){ return o.value; }).filter(Boolean);
  })()`)
  assert(offered.length > 0, 'the picker offers no step to connect to')
  assert(offered.indexOf('choose') < 0, 'the picker offers the step being connected')

  await ctx.evaluate(`(function(){
    var s = document.querySelector('[data-pg="connect-to"]');
    s.value = 'smoke';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await ctx.sleep(160)
  assertEqual(await ctx.count('[data-pg="connect-add"]'), 1,
    'picking a target did not offer the press it makes possible')
  assertEqual(await ctx.evaluate(`document.querySelector('[data-pg="connect-add"]').disabled`), false,
    'Connect stays dead after a target was picked')

  await ctx.click('[data-pg="connect-add"]')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-edge'), start + 1, 'edge count after connecting through the pane')

  /* And the step it just pointed at is gone from the list: a control that
   * offers a connection it will refuse is worse than one offering nothing. */
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  const after = await ctx.evaluate(`(function(){
    var s = document.querySelector('[data-pg="connect-to"]');
    return Array.prototype.map.call(s.options, function(o){ return o.value; }).filter(Boolean);
  })()`)
  assert(after.indexOf('smoke') < 0, 'the picker still offers a step it is already connected to')
  assertEqual(await ctx.count('.pg-edge'), start + 1,
    'the second visit to the picker wrote a connection by itself')
})

check('inspector', 'the connections a step has and the way to add one are one section', async (ctx) => {
  /* The pane printed "Connect to another step" as one field and "Connections"
   * as the next, fifteen pixels apart: two headings, two blocks, one topic, and
   * a reader left to work out that the picker belonged to the list above it.
   * The picker is now the last row of the connections group. */
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  const shape = await ctx.evaluate(`(function(){
    var wrap = document.querySelector('[data-pg="connect-to-wrap"]');
    if (!wrap) return { missing: true };
    var group = wrap.closest('.pg-insp-field');
    var select = document.querySelector('[data-pg="connect-to"]');
    return {
      inGroup: !!group && group.getAttribute('role') === 'group' && group.getAttribute('aria-labelledby') === 'pg-wires',
      headings: document.querySelectorAll('label[for="pg-connect-to"]').length,
      name: select ? select.getAttribute('aria-label') : null,
      groups: document.querySelectorAll('.pg-insp-field[role="group"]').length
    };
  })()`)
  assert(!shape.missing, 'the picker is gone from the pane')
  assert(shape.inGroup, 'the picker is not inside the connections group')
  assertEqual(shape.headings, 0, 'the picker grew a second heading of its own')
  assert(shape.name && !/^editor\./.test(shape.name), `the picker lost its accessible name: ${shape.name}`)
  assertEqual(shape.groups, 1, 'the pane draws more than one named group')
})

check('inspector', 'a step lists the connections it already has, and pressing one opens it', async (ctx) => {
  /* The pane could add a connection and never list one. Seeing or changing an
   * existing wire meant finding a 1.5px line on the canvas -- and the same
   * pane's Connect field filed that neighbour under "already linked", so it
   * named a connection it would not show. Measured on the node route at
   * 1280x800: `triage` arrives from one step and leaves for two, and the pane
   * mentioned none of the three. */
  await ctx.open('view=node&graph=monkey-testing&node=triage')

  const rows = await ctx.evaluate(`(function(){
    return Array.prototype.map.call(document.querySelectorAll('.pg-insp-wire'), function (row) {
      var box = row.getBoundingClientRect();
      return {
        hook: row.getAttribute('data-pg'),
        text: row.textContent,
        h: Math.round(box.height),
        w: Math.round(box.width)
      };
    });
  })()`)
  assertEqual(rows.length, 3, `the pane listed ${rows.length} of the step's 3 connections`)
  rows.forEach((row) => {
    assert(/^wire-/.test(row.hook), `a connection row has no hook: ${JSON.stringify(row)}`)
    assert(row.h >= 24, `a connection row is ${row.h}px tall, under the 24px floor`)
    assert(/On (success|failure)/.test(row.text), `a row does not say how the connection is taken: ${row.text}`)
  })

  /* Both directions, and named as such: an inbound wire is not an outbound one,
   * and a list that merged them would not answer either question. */
  const heads = await ctx.evaluate(`(function(){
    return Array.prototype.map.call(document.querySelectorAll('.pg-insp-wires-head'), function (head) {
      return head.textContent;
    });
  })()`)
  assertEqual(heads.join('|'), 'Comes from|Goes to', `the lists are not named by direction: ${heads.join('|')}`)

  /* The row is the wire, so pressing it has to land on the connection's own
   * pane -- the same one a click on the line opens. */
  await ctx.click('.pg-insp-wire')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-insp-wire'), 0, 'the step pane is still painting after a connection was picked')
  const title = await ctx.text('.pg-insp-title')
  assert(/connection/i.test(title || ''), `pressing a connection row landed somewhere else: ${title}`)
  const sub = await ctx.text('.pg-insp-sub')
  assert(/\u2192/.test(sub || ''), `the connection pane does not say which way it runs: ${sub}`)

  /* A step with no wires says so instead of showing an empty box. A step just
   * added is the one everybody meets first, and it has no connections at all. */
  await ctx.open('view=canvas&graph=monkey-testing&layout=raw')
  const was = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(420)
  assertEqual(await ctx.count('.pg-node'), was + 1, 'the new step was not added')
  assertEqual(await ctx.count('.pg-insp-wire'), 0, 'a step with no connections lists one anyway')
  const pane = await ctx.text('.pg-insp')
  assert(/Nothing is connected to this step yet/.test(pane),
    'a step with no wires does not say so: ' + pane)
})

check('inspector', 'a step pointed at every other step is told so instead of shown a dead picker', async (ctx) => {
  /* With every other step already linked, the select holds nothing but its
   * placeholder and Connect can never enable: two dead controls. The row
   * becomes the sentence instead. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  for (const target of ['smoke', 'brief', 'gate']) {
    await ctx.click('.pg-node[data-node-id="choose"]')
    await ctx.sleep(200)
    const present = await ctx.count('[data-pg="connect-to"]')
    if (!present) break
    const has = await ctx.evaluate(`(function(){
      var s = document.querySelector('[data-pg="connect-to"]');
      for (var i = 0; i < s.options.length; i++) if (s.options[i].value === '${target}') return true;
      return false;
    })()`)
    if (!has) continue
    await ctx.evaluate(`(function(){
      var s = document.querySelector('[data-pg="connect-to"]');
      s.value = '${target}';
      s.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await ctx.sleep(160)
    await ctx.click('[data-pg="connect-add"]')
    await ctx.sleep(240)
  }

  /* Connecting selects the connection it just made — the drag path has always
   * done that, because naming a new edge is the next thing a person wants.
   * So step back onto the step before asking what its pane says. */
  await ctx.click('.pg-node[data-node-id="choose"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('[data-pg="connect-to"]'), 0,
    'the picker is still offered with nothing left to pick')
  assertEqual(await ctx.count('[data-pg="connect-add"]'), 0,
    'a Connect button is still offered with nothing left to pick')
  const hint = await ctx.text('.pg-insp-connect')
  assert(hint === null, 'the picker row is still painted')
  const sentence = await ctx.evaluate(`(function(){
    var hints = document.querySelectorAll('.pg-insp-field .pg-insp-hint');
    return hints.length ? hints[0].textContent : null;
  })()`)
  assert(sentence && sentence.length > 10, `nothing explains why the picker is gone: ${sentence}`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(sentence), `the explanation still carries a placeholder: ${sentence}`)
})

check('inspector', 'the pane offers no Delete of its own, and the menu one still works', async (ctx) => {
  await ctx.open('view=node&graph=monkey-testing&node=scope')
  /* Measured before this: view=node mounted a Delete in the pane at
     y=894 and a Delete in the bar at y=94, both wired to the same
     deleteSelection. Nothing on screen said which was which, and the pane
     one was the one that took the scroll. The bar keeps it, because the bar
     is the only Delete that exists on every view. */
  assertEqual(await ctx.count('[data-pg="delete-node"]'), 0, 'Delete hooks inside the pane')
  assertEqual(await ctx.count('.pg-insp-side [data-pg="delete"], .pg-side [data-pg="delete"]'), 0, 'Delete in the pane')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="more"]')
  await ctx.click('[data-pg="delete"]')
  assertEqual(await ctx.count('.pg-node'), before - 1, 'node count after Delete in the menu')
})

check('inspector', 'no two controls on one screen answer to the same name', async (ctx) => {
  /* Measured before this: view=node painted two buttons both reading Delete,
     one in the bar at y=94 and one in the pane at y=894, wired to the same
     handler. Every check passed, because each one asked "does Delete work"
     and either Delete answered yes. What was missing was the question this
     asks instead: a name is how a person tells one control from another, so
     one screen cannot afford two controls with one name.
     Names come from the same two places the browser reads them: aria-label
     first, then the painted text. A control with neither is not named, and
     is caught by the check that every control is reachable instead. */
  const routes = [
    'view=canvas&graph=monkey-testing&layout=raw',
    'view=canvas&graph=release-gate-review&layout=raw',
    'view=node&graph=monkey-testing&node=scope',
    'view=node&graph=release-gate-review&node=brief',
    'view=palette&graph=monkey-testing&layout=raw',
    'view=launcher&launcher=overlay&graph=monkey-testing'
  ]
  const duplicates = []
  for (const route of routes) {
    await ctx.open(route)
    const found = await ctx.evaluate(`(function(){
      var seen = {};
      document.querySelectorAll('button').forEach(function (el) {
        var box = el.getBoundingClientRect();
        if (!box.width || !box.height) return;
        var name = el.getAttribute('aria-label') || el.textContent || '';
        name = name.replace(/\\s+/g, ' ').trim();
        if (!name) return;
        (seen[name] = seen[name] || []).push(el.getAttribute('data-pg') || el.className);
      });
      return JSON.stringify(Object.keys(seen)
        .filter(function (key) { return seen[key].length > 1 })
        .map(function (key) { return key + ' (' + seen[key].join(', ') + ')' }));
    })()`)
    const list = JSON.parse(found || '[]')
    list.forEach((entry) => duplicates.push(route.split('&')[0] + ' ' + route.split('&')[1] + ': ' + entry))
  }
  assertEqual(duplicates.length, 0, `controls sharing one name: ${duplicates.join(' | ')}`)
})

check('inspector', 'no two controls in the connection pane carry the same label', async (ctx) => {
  /* Measured on a predicate connection: three controls were all labelled
   * "Condition" — the kind, the tier and the file path — so the pane said one
   * word three times and never said which control was which. A label that
   * repeats is not a label.
   *
   * The first one has since been renamed too: a wire has no "kind", and the
   * menu it labels offers routes ("On success", "On failure"), so the pane was
   * asking a question its choices did not answer. Each label here now names the
   * question its own control answers. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')
  const steps = await ctx.count('.pg-node')
  await ctx.evaluate(`document.querySelector('.pg-root').focus(); 'ok'`)
  for (let i = 0; i < steps + 1; i += 1) await ctx.key('ArrowRight')
  const read = async () => JSON.parse(await ctx.evaluate(`(function(){
    var pane = document.querySelector('.pg-insp');
    if (!pane) return JSON.stringify({ title: null, labels: [] });
    return JSON.stringify({
      title: (pane.querySelector('.pg-insp-title') || {}).textContent || null,
      labels: Array.prototype.map.call(pane.querySelectorAll('label'), function (l) {
        return (l.textContent || '').trim();
      })
    });
  })()`))
  const rest = await read()
  assertEqual(rest.title, 'Connection details', `the caret is not on a connection: ${JSON.stringify(rest.title)}`)
  assertEqual(rest.labels.join('|'), 'How this wire is taken',
    `a connection at rest is labelled ${JSON.stringify(rest.labels)}`)

  await ctx.evaluate(`(function(){
    var pane = document.querySelector('.pg-insp');
    var select = pane ? pane.querySelector('select[id$="-kind"]') : null;
    if (!select) return 'missing';
    var set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(select, 'predicate');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`)
  await ctx.sleep(220)
  const judged = await read()
  assertEqual(judged.labels.length, new Set(judged.labels).size,
    `labels repeat on a judged connection: ${JSON.stringify(judged.labels)}`)
  assertEqual(judged.labels.join(' | '), 'How this wire is taken | Checked by | What must be true',
    `a judged connection is labelled ${JSON.stringify(judged.labels)}`)

  await ctx.evaluate(`(function(){
    var pane = document.querySelector('.pg-insp');
    var select = pane ? pane.querySelector('select[id$="-tier"]') : null;
    if (!select) return 'missing';
    var set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(select, 'host');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`)
  await ctx.sleep(220)
  const host = await read()
  assertEqual(host.labels.join(' | '), 'How this wire is taken | Checked by | Host check | File path',
    `a host connection is labelled ${JSON.stringify(host.labels)}`)
})

check('inspector', 'a step changes its kind from the pane, not only from the right-click menu', async (ctx) => {
  /* Turning a task into a check is a property of the step, and the only way in
   * was the card's right-click menu: nothing in the pane, nothing on the bar,
   * and no key. A keyboard-only reader could not do it at all. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.click('[data-pg="more-toggle"]')
  await ctx.sleep(180)
  const read = () => ctx.evaluate(`(function(){
    var select = document.querySelector('.pg-insp select[id$="-kind"]');
    if (!select) return null;
    var label = document.querySelector('.pg-insp label[for="' + select.id + '"]');
    return JSON.stringify({ value: select.value, label: (label ? label.textContent : '').trim() });
  })()`)
  const before = JSON.parse(await read())
  assertEqual(before.value, 'task', `the kind select starts on ${JSON.stringify(before.value)}`)
  assert(/^Kind/.test(before.label), `the control is labelled ${JSON.stringify(before.label)}`)

  await ctx.evaluate(`(function(){
    var select = document.querySelector('.pg-insp select[id$="-kind"]');
    select.value = 'check';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`)
  await ctx.sleep(220)
  const after = JSON.parse(await read())
  assertEqual(after.value, 'check', 'the select did not take the new kind')

  await ctx.click('[data-pg="save"]')
  await ctx.sleep(260)
  const doc = await ctx.lastCall('save')
  const node = doc && doc.nodes ? doc.nodes.find((entry) => entry.id === 'brief') : null
  assertEqual(node && node.kind, 'check', 'the saved step kept its old kind')
})

check('inspector', 'the three ways to close something do not share one word', async (ctx) => {
  /* Measured on the step pane with a refusal showing: the pane's cross and the
   * notice's cross were both announced "Close", and the overlay's cross made
   * three. A screen reader listing the controls on that screen says "Close,
   * button. Close, button." and the reader has to press one to find out which
   * close it is. Each control now names what it closes. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.fill('#pg-node-brief-instruction', 'A sentence the plan does not have.')
  await ctx.click('[data-pg="pane-close"]')
  await ctx.sleep(200)
  const crosses = await ctx.evaluate(`(function(){
    var out = [];
    Array.prototype.forEach.call(
      document.querySelectorAll('.pg-insp-dismiss, .pg-banner-close'),
      function (button) {
        out.push({ hook: button.getAttribute('data-pg') || '', name: button.getAttribute('aria-label') || '' });
      }
    );
    return out;
  })()`)
  assertEqual(crosses.length, 2, `the refusal banner and the pane did not both show a cross: ${JSON.stringify(crosses)}`)
  const names = crosses.map((entry) => entry.name)
  assertEqual(new Set(names).size, names.length, `two crosses answer to the same name: ${JSON.stringify(names)}`)
  assert(names.indexOf('Close') < 0, `a cross is still announced only as "Close": ${JSON.stringify(names)}`)
  assert(names.indexOf('Close the step pane') >= 0, `the pane's cross is announced ${JSON.stringify(names)}`)
  assert(names.indexOf('Dismiss this notice') >= 0, `the notice's cross is announced ${JSON.stringify(names)}`)

  await ctx.open('view=launcher&launcher=overlay&graph=monkey-testing')
  const overlay = await ctx.evaluate(`(function(){
    var button = document.querySelector('[data-pg="overlay-close"]');
    return button ? button.getAttribute('aria-label') : '';
  })()`)
  assertEqual(overlay, 'Close', `the dialog's cross is announced ${JSON.stringify(overlay)}`)
})

check('names', 'every name a control points at exists, and every control has one', async (ctx) => {
  /* The first version of the pane's connection list labelled it with a
   * `<label for="pg-wires">` and there was no control carrying that id: a
   * reference that resolves to nothing. Nobody sees a dangling reference --
   * a sighted reader sees a heading, and a screen reader sees an unnamed
   * group -- which is exactly the kind of defect that survives every visual
   * check. Measured across six screens before the fix: `LABEL -> pg-wires`
   * on the step pane, and nothing anywhere else.
   *
   * The three rules below are the ones the browser itself relies on: an id
   * appears once, every `for`/`aria-labelledby`/`aria-describedby` points at
   * an element that exists, and every visible control can be named by the
   * mechanism its own tag uses. */
  const routes = [
    { query: 'view=canvas&graph=monkey-testing&layout=raw', root: '.pg-root', why: 'the running plan' },
    { query: 'view=canvas&graph=release-gate-review&layout=raw', root: '.pg-root', why: 'a plan in review' },
    { query: 'view=node&graph=monkey-testing&node=triage', root: '.pg-root', why: 'the step pane' },
    { query: 'view=palette&graph=monkey-testing&layout=raw', root: '.pg-root', why: 'one of every kind' },
    { query: 'view=launcher&launcher=overlay&graph=monkey-testing', root: '.pgx-dialog', why: 'the overlay' },
    { query: 'view=launcher&launcher=pick', root: '.pgx-dialog', why: 'the plan index' }
  ]
  const dangling = []
  const unnamed = []
  const shared = []
  let measured = 0

  for (const route of routes) {
    await ctx.open(route.query)
    const rows = await ctx.evaluate(`(function(){
      var root = document.querySelector(${JSON.stringify(route.root)});
      if (!root) return null;
      function name(el) {
        var label = el.getAttribute('aria-label');
        if (label && label.trim()) return label.trim();
        var by = el.getAttribute('aria-labelledby');
        if (by) {
          var named = by.split(/\\s+/).map(function (id) {
            var node = document.getElementById(id);
            return node ? node.textContent : '';
          }).join(' ').trim();
          if (named) return named;
        }
        if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') {
          if (el.id) {
            var own = document.querySelector('label[for="' + el.id + '"]');
            if (own) return own.textContent.trim();
          }
          var up = el.closest('label');
          if (up) return up.textContent.trim();
        }
        return (el.textContent || '').trim();
      }

      var bad = [];
      var missing = [];
      [].forEach.call(root.querySelectorAll('[for], [aria-labelledby], [aria-describedby]'), function (el) {
        var attr = el.getAttribute('for') ||
          el.getAttribute('aria-labelledby') ||
          el.getAttribute('aria-describedby');
        attr.split(/\\s+/).forEach(function (id) {
          if (id && !document.getElementById(id)) {
            bad.push(el.tagName + (el.className ? '.' + String(el.className).split(' ')[0] : '') + ' -> ' + id);
          }
        });
      });

      var controls = [].slice.call(root.querySelectorAll('button, select, input, textarea, a[href], [role="button"]'));
      controls.forEach(function (el) {
        if (el.type === 'hidden') return;
        var box = el.getBoundingClientRect();
        if (!box.width || !box.height) return;
        if (!name(el)) {
          missing.push(el.tagName + (el.getAttribute('data-pg') ? '[' + el.getAttribute('data-pg') + ']' : ''));
        }
      });

      var ids = {};
      var twice = [];
      [].forEach.call(document.querySelectorAll('[id]'), function (el) {
        if (ids[el.id]) twice.push(el.id);
        ids[el.id] = true;
      });

      return {
        dangling: bad,
        unnamed: missing,
        shared: twice,
        controls: controls.length
      };
    })()`)
    assert(rows, `${route.why}: the screen painted nothing to audit`)
    measured += rows.controls
    rows.dangling.forEach((hit) => dangling.push(`${route.why}: ${hit}`))
    rows.unnamed.forEach((hit) => unnamed.push(`${route.why}: ${hit}`))
    rows.shared.forEach((hit) => shared.push(`${route.why}: ${hit}`))
  }

  assert(measured >= 40, `only ${measured} controls were audited across ${routes.length} screens`)
  assertEqual(shared.length, 0, 'an id appears twice, so a reference to it reaches one of them:\n        ' + shared.join('\n        '))
  assertEqual(dangling.length, 0, 'a name points at an element that is not there:\n        ' + dangling.join('\n        '))
  assertEqual(unnamed.length, 0, 'a control has no name:\n        ' + unnamed.join('\n        '))
})

check('inspector', 'the goal is not on the bar until someone asks to change it', async (ctx) => {
  /* The row used to print the plan's start and expected result across the top
   * of the canvas on every screen, under two labels and beside a button:
   * measured at 1280 on the review route it was a 39px band whose whole content
   * was sentences the plan itself is made of, and the plan's own first step
   * says the same thing one band lower. It is an edit now, opened from the
   * overflow menu, or by itself on a plan that has no goal to read. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.count('.pg-frame'), 0, 'a stated goal still paints a row on the bar')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 0, 'a stated goal is still a box to fill')
  assertEqual(await ctx.count('[data-pg="frame-expected"]'), 0, 'a stated goal is still a box to fill')
  assertEqual(await ctx.count('[data-pg="goal-edit"]'), 0, 'the menu item is on screen with no menu open')
  await ctx.openMenu()
  assertEqual(await ctx.count('[data-pg="goal-edit"]'), 1, 'nothing offers to change the goal')

  /* Asked for, the fields arrive holding what the plan says, and the way back
   * arrives with them. */
  await ctx.click('[data-pg="goal-edit"]')
  await ctx.sleep(160)
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 1, 'asking for the goal did not produce the field')
  assertEqual(await ctx.count('[data-pg="frame-close"]'), 1, 'the open fields have no way back')
  assertEqual(await ctx.count('.pg-frame-value'), 0, 'the sentence is still painted behind the boxes')
  const start = await ctx.value('[data-pg="frame-start"]')
  const expected = await ctx.value('[data-pg="frame-expected"]')
  assert(start.indexOf('Build 4412 is staged') >= 0, `the start is not in its field: ${start}`)
  assert(expected.indexOf('The smoke run is green') >= 0, `the expected result is not in its field: ${expected}`)

  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(160)
  assertEqual(await ctx.count('.pg-frame'), 0, 'closing the row left it on the canvas')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 0, 'closing the row left the boxes on screen')

  /* And a plan with nothing stated asks on arrival, because there is nothing to
   * read. The palette fixture carries an empty goal on purpose. */
  await ctx.open('view=canvas&graph=palette&layout=raw')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 1, 'a plan with no goal does not ask for one')
  assertEqual(await ctx.count('[data-pg="frame-close"]'), 1, 'a plan with no goal opens no way back')

})

check('pane', 'a wire in the step pane opens the connection, not the step', async (ctx) => {
  /* The pane lists the wires leaving a step as rows, and every row is a button.
   * The driver selected wires on the canvas only, so `wire-<id>` was a family of
   * controls nothing ever pressed. */
  await ctx.open('view=node&graph=release-gate-review&node=stage')
  assertEqual(await ctx.count('.pg-insp-wire'), 3, 'the step with three wires does not list them')
  await ctx.click('[data-pg="wire-f2"]')
  await ctx.sleep(220)
  const text = await ctx.evaluate(`document.querySelector('.pg-side').innerText`)
  assert(text.indexOf('Connection details') >= 0,
    `pressing a wire row opened ${JSON.stringify(String(text).slice(0, 60))}`)
  assert(text.indexOf('f2') >= 0, 'the connection that opened is not the wire that was pressed')
  assertEqual(await ctx.count('[data-pg="pane-close"]'), 1, 'the wire pane has no way back')
})

check('layout', 'the goal form is finished by Done, not by Close', async (ctx) => {
  /* The row's one button toggles between `Goal` and something, and the
   * something it used to say was `Close` — 12px from the end of a row that
   * belongs to the plan, one line above the toolbar, in a dialog that has a
   * Close of its own. Nothing it does is closeable: the row stays, the read
   * line comes back. Measured on a brand-new plan at 1280x800, the word was
   * the only thing in that band a person could get wrong. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openMenu()
  const open = await ctx.evaluate(`(function(){
    var b = document.querySelector('[data-pg="goal-edit"]');
    return b ? { text: (b.textContent || '').trim(), label: b.getAttribute('aria-label') } : null;
  })()`)
  assert(open !== null, 'a plan with no goal offers no way to state one')
  assertEqual(open.text, 'Edit goal', `the menu item that opens the goal says ${JSON.stringify(open.text)}`)

  await ctx.click('[data-pg="goal-edit"]')
  await ctx.sleep(160)
  const done = await ctx.evaluate(`(function(){
    var b = document.querySelector('[data-pg="frame-close"]');
    var frame = document.querySelector('.pg-frame');
    if (!b || !frame) return null;
    var close = [].slice.call(frame.querySelectorAll('button')).filter(function (el) {
      return /close/i.test((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || ''));
    }).length;
    return { text: (b.textContent || '').trim(), label: b.getAttribute('aria-label'), close: close };
  })()`)
  assert(done !== null, 'the open fields have no way back')
  assertEqual(done.text, 'Done', `the open fields are finished by ${JSON.stringify(done.text)}`)
  assertEqual(done.close, 0, 'a control in the goal row is still announced as Close')
  assertEqual(done.label, 'Done', `the finished-by button is announced as ${JSON.stringify(done.label)}`)

  /* And pressing it puts the sentence back, so the label describes the press. */
  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(160)
  assertEqual(await ctx.count('.pg-frame'), 0, 'Done left the row on the canvas')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 0, 'Done left the fields on the canvas')
})

check('layout', 'a thumb fits every control on a phone', async (ctx) => {
  /* Measured at 390x844: every button on this surface rendered 28px tall and the
   * three crosses 24x24 -- 7mm and 6mm of glass for a thumb that needs 9. The
   * sizes are a media query below 420, so the mouse layout must not move. */
  await ctx.resize(390, 844)
  await ctx.open('view=canvas&graph=blank&layout=raw')
  await ctx.sleep(240)
  const phone = await ctx.evaluate(`(function(){
    function box(sel){ var el = document.querySelector(sel); if (!el) return null; var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    var bar = [].slice.call(document.querySelectorAll('.pg-bar .pg-btn')).map(function(el){ return Math.round(el.getBoundingClientRect().height) });
    return { bar: bar, toggle: box('[data-pg="legend-toggle"]'), grip: box('[data-pg="legend-grip"]'), field: box('[data-pg="frame-start"]'), more: box('[data-pg="more"]') };
  })()`)
  assert(phone.bar.length > 0, 'the phone bar offers nothing to measure')
  assert(phone.bar.every(function (h) { return h >= 36 }),
    `at 390 the bar buttons are ${phone.bar.join(', ')}px tall`)
  assert(phone.toggle !== null && phone.toggle.w >= 32 && phone.toggle.h >= 32,
    `at 390 the legend caret is ${phone.toggle ? phone.toggle.w + 'x' + phone.toggle.h : 'null'}`)
  assert(phone.grip !== null && phone.grip.h >= 32,
    `at 390 the legend grip is ${phone.grip ? phone.grip.h : 'null'}px tall`)
  assert(phone.more !== null && phone.more.w >= 36 && phone.more.h >= 36,
    `at 390 the menu button is ${phone.more ? phone.more.w + 'x' + phone.more.h : 'null'}`)
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.sleep(240)
  const chip = await ctx.evaluate(`(function(){ var el = document.querySelector('[data-pg="clipped"]'); if (!el) return null; var r = el.getBoundingClientRect(); return Math.round(r.height) })()`)
  assert(chip !== null && chip >= 32, `at 390 the off-screen hint is ${chip}px tall`)
  assert(phone.field !== null && phone.field.h >= 32,
    `at 390 the goal field is ${phone.field ? phone.field.h : 'null'}px tall`)

  await ctx.open('view=launcher&launcher=overlay')
  await ctx.sleep(240)
  const cross = await ctx.evaluate(`(function(){ var el = document.querySelector('[data-pg="overlay-close"]'); if (!el) return null; var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })()`)
  assert(cross !== null && cross.w >= 32 && cross.h >= 32,
    `at 390 the overlay cross is ${cross ? cross.w + 'x' + cross.h : 'null'}`)

  /* The pane's own cross keeps its 24x24. It was tried at 32 and the head gave
   * the 8px straight back to the canvas: measured at 449x700 the pane already
   * sits at its max-height with the canvas on its 120px floor, so the pane grew
   * to 392px of a 510px body and started scrolling. 24x24 is WCAG 2.5.8 AA. */

  /* And the mouse layout keeps the row it had. */
  await ctx.resize(1280, 800)
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.sleep(240)
  const wide = await ctx.evaluate(`(function(){
    function box(sel){ var el = document.querySelector(sel); if (!el) return null; var r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    var bar = [].slice.call(document.querySelectorAll('.pg-bar .pg-btn')).map(function(el){ return Math.round(el.getBoundingClientRect().height) });
    return { bar: bar, toggle: box('[data-pg="legend-toggle"]') };
  })()`)
  assert(wide.bar.length > 0 && wide.bar.every(function (h) { return h === 28 }),
    `at 1280 the bar buttons are ${wide.bar.join(', ')}px tall`)
  assert(wide.toggle !== null && wide.toggle.w === 24,
    `at 1280 the legend caret is ${wide.toggle ? wide.toggle.w : 'null'}px wide`)
})

check('layout', 'no control runs off the edge of a phone', async (ctx) => {
  /* The chrome grew its controls to a thumb in this release; the other half of
   * the claim is that none of them leaves the screen. Measured at 390 on four
   * routes: 39 controls, none outside the viewport and none a sliver. The graph
   * may run off -- it says so with its own hint, and that hint is asserted by
   * the thumb check above. */
  await ctx.resize(390, 844)
  const routes = [
    'view=canvas&graph=release-gate-review&layout=raw',
    'view=canvas&graph=blank&layout=raw',
    'view=node&graph=release-gate-review&node=brief&layout=raw',
    'view=launcher&launcher=overlay&graph=monkey-testing&layout=raw'
  ]
  const off = []
  const slivers = []
  let total = 0
  for (const route of routes) {
    await ctx.open(route)
    await ctx.sleep(240)
    const seen = await ctx.evaluate(`(function(){
      var off = [], slivers = [], n = 0;
      var all = document.querySelectorAll('button, input, select, textarea, [role="menuitem"]');
      for (var i = 0; i < all.length; i++) {
        var el = all[i], r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        n++;
        var hook = (el.getAttribute('data-pg') || el.tagName) + ' ' + (el.getAttribute('aria-label') || '');
        if (r.right > innerWidth + 1 || r.left < -1) off.push(hook.trim() + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
        if (r.height < 24 || r.width < 24) slivers.push(hook.trim() + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
      return { n: n, off: off, slivers: slivers };
    })()`)
    total += seen.n
    if (seen.off.length) off.push(route.split('&')[0] + ': ' + seen.off[0])
    if (seen.slivers.length) slivers.push(route.split('&')[0] + ': ' + seen.slivers[0])
  }
  assert(total >= 30, `only ${total} controls were reachable at 390`)
  assert(off.length === 0, `at 390 a control leaves the screen: ${off.join(', ')}`)
  assert(slivers.length === 0, `at 390 a control is smaller than 24px: ${slivers.join(', ')}`)
})

check('layout', 'the goal row holds the only decision while it is open', async (ctx) => {
  /* With the row open there were two ways to finish on one screen: `Done` in
   * the row and `Approve` in the band, and the band went on asking for a note
   * while the person was still writing the goal. Measured at 390 on a fresh
   * plan, that stack put ~500px of chrome above a canvas that had not started.
   * While the row is open the band keeps only its title; closing it brings the
   * decision back. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.sleep(150)
  assertEqual(await ctx.count('[data-pg="approve"]'), 1, 'a review with no open row offers no decision')
  await ctx.openMenu()
  await ctx.click('[data-pg="goal-edit"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-frame'), 1, 'the goal row did not open')
  assertEqual(await ctx.count('[data-pg="approve"]'), 0, 'the band still offers Approve while the goal is being edited')
  assertEqual(await ctx.count('[data-pg="keep-planning"]'), 0, 'the band still offers Keep planning while the goal is being edited')
  assertEqual(await ctx.count('[data-pg="review-note"]'), 0, 'the band still asks for a note while the goal is being edited')
  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-frame'), 0, 'Done left the row on the canvas')
  assertEqual(await ctx.count('[data-pg="approve"]'), 1, 'closing the goal row did not bring the decision back')
})

check('inspector', 'Draft start and result reaches the host with both fields', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.fillAndBlur('[data-pg="frame-start"]', 'A green main branch')
  await ctx.fillAndBlur('[data-pg="frame-expected"]', 'A signed-off release note')
  /* One button, one owner: the row drafts from what its own two fields currently
   * show. It used to be one of two — the inspector's pane carried a second form
   * over the same two `meta` keys — and the pair is what the check below rules out. */
  await ctx.click('[data-pg="frame-draft"]')
  await ctx.sleep(260)
  const recorded = await ctx.calls()
  assert(recorded.indexOf('frame') >= 0, 'the framing button never reached the host')
  const input = await ctx.lastCall('frame')
  assertEqual(input && input.start, 'A green main branch', 'the start sent to the model')
  assertEqual(input && input.expectedResult, 'A signed-off release note', 'the expected result sent')
})

check('inspector', 'a refusal with a value in it is filled in, not printed with braces', async (ctx) => {
  /* The host refuses with `PLAN_GRAPH_STALE_REVISION`, whose sentence is
   * written against `{revision}`. The two catches that paint it used to build
   * the key themselves and call the formatter with no values — which leaves a
   * template alone — so the person read "Revision {revision} is no longer
   * current." A refusal is the one moment the text has to carry facts. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw&refuse=revision')
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.fillAndBlur('[data-pg="frame-start"]', 'A green main branch')
  await ctx.click('[data-pg="frame-draft"]')
  await ctx.sleep(260)
  const note = await ctx.text('.pg-frame-note')
  assert(/4/.test(note), `the refusal did not carry the revision: ${note}`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(note), `a placeholder survived to the screen: ${note}`)
  assert(!/error\.PLAN_GRAPH_/.test(note), `the key was printed instead of the sentence: ${note}`)
})

check('inspector', 'a refusal reads as one, and it is readable in full', async (ctx) => {
  /* Two defects stacked here, and the check above saw neither because it reads
   * `textContent`, which CSS clipping does not touch.
   *
   * Colour: the note was painted with one class whatever its outcome, so a
   * refusal and "Applied. Undo reverts it." both came out rgb(129,133,140) —
   * measured grey against grey. `.pg-frame-note--error` had been declared in
   * this stylesheet from the start and was never applied to anything.
   *
   * Width: the line carried `max-width:22ch; white-space:nowrap` with an
   * ellipsis. That fits the 25-character success sentence; the refusal is 80
   * characters and showed 35% of itself — `Revision 4 is no longer c...` at
   * 1280px, 1600px, 960px and 390px alike. The one line a person has to read
   * was the one line cut off.
   */
  const measure = `(function(){
    var n = document.querySelector('.pg-frame-note');
    if (!n) return null;
    var cs = getComputedStyle(n);
    var r = n.getBoundingClientRect();
    var paint = document.createElement('canvas').getContext('2d');
    paint.font = cs.fontSize + ' ' + cs.fontFamily;
    var needed = paint.measureText(n.textContent).width;
    return {
      cls: n.className,
      color: cs.color,
      w: Math.round(r.width),
      needed: Math.round(needed),
      clipped: n.scrollWidth > n.clientWidth + 1,
      shows: needed > 0 ? Math.round(100 * Math.min(1, r.width / needed)) : 0
    };
  })()`

  await ctx.open('view=canvas&graph=release-gate-review&layout=raw&refuse=revision')
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.fillAndBlur('[data-pg="frame-start"]', 'A green main branch')
  await ctx.click('[data-pg="frame-draft"]')
  await ctx.sleep(260)
  const refused = await ctx.evaluate(measure)
  assert(refused, 'the refusal note was not painted at all')
  assert(/--error/.test(refused.cls), `a refusal is not painted as one: ${refused.cls}`)
  assertEqual(refused.clipped, false, 'the refusal sentence is cut off on screen')
  assert(refused.shows >= 99, `the refusal shows ${refused.shows}% of itself`)
  assert(!/129, 133, 140/.test(refused.color), 'a refusal still wears the neutral label colour')

  /* The success path must not wear it either — the two outcomes have to differ
   * from each other, not merely from the page. It is read from the banner, not
   * from the row: the row exists to get a goal written down, so once the draft
   * writes one it steps out of the way and reports where it cannot take the
   * sentence with it. */
  const bannerNote = `(function(){
    var n = document.querySelector('.pg-banner');
    if (!n) return null;
    var cs = getComputedStyle(n);
    var r = n.getBoundingClientRect();
    var paint = document.createElement('canvas').getContext('2d');
    paint.font = cs.fontSize + ' ' + cs.fontFamily;
    var needed = paint.measureText(n.textContent).width;
    return {
      cls: n.className,
      color: cs.color,
      w: Math.round(r.width),
      needed: Math.round(needed),
      clipped: n.scrollWidth > n.clientWidth + 1,
      shows: needed > 0 ? Math.round(100 * Math.min(1, r.width / needed)) : 0
    };
  })()`
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.fillAndBlur('[data-pg="frame-start"]', 'A green main branch')
  await ctx.click('[data-pg="frame-draft"]')
  await ctx.sleep(340)
  const applied = await ctx.evaluate(bannerNote)
  assert(applied, 'the success note was not painted at all')
  assertEqual(await ctx.count('.pg-frame'), 0, 'a written goal left its row open on the canvas')
  assert(/--ok/.test(applied.cls), `a success is not painted as one: ${applied.cls}`)
  assert(applied.cls !== refused.cls, 'both outcomes still wear the same class')
  assert(applied.color !== refused.color, 'both outcomes still wear the same colour')

  /* And the row still holds together. Giving the note a line of its own with
   * `flex:1 1 100%` inside a nowrap row collapsed both inputs to clientWidth 0
   * and painted them on top of the button; the row has to wrap for the note to
   * take a second line without taking the first one with it. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.openGoal()
  await ctx.sleep(140)
  const start = await ctx.box('[data-pg="frame-start"]')
  const expected = await ctx.box('[data-pg="frame-expected"]')
  assert(start && start.width > 200, `the start field collapsed to ${start && start.width}px`)
  assert(expected && expected.width > 200, `the expected-result field collapsed to ${expected && expected.width}px`)
})

check('inspector', 'the plan framing has one owner, and it is the canvas row', async (ctx) => {
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual((await ctx.selectedIds()).length, 0, 'something was selected at the start')
  /*
   * Counted rather than read. This pane used to carry its own copy of the start
   * and expected-result form, so the number the overlay painted twice for a
   * 1600px window was two — and the two boxes wrote the same two `meta` keys
   * through different paths, so what the plan said depended on which box you
   * had last typed in. A duplicate is still a duplicate: it shows up here as a
   * count of 2.
   */
  /* And before anyone asks for them, the row is a sentence: no field to fill
   * in, which is the whole point of the read state. */
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 0, 'the goal is a box before it is asked for')
  await ctx.click('[data-pg="more"]')
  assertEqual(await ctx.count('[data-pg="goal-edit"]'), 1, 'nothing offers to edit the goal')
  await ctx.click('[data-pg="goal-edit"]')
  await ctx.sleep(140)
  assertEqual(await ctx.count('#pg-plan-start'), 0, 'the pane still draws a start field')
  assertEqual(await ctx.count('#pg-plan-expected'), 0, 'the pane still draws an expected-result field')
  assertEqual(await ctx.count('[data-pg="frame-run"]'), 0, 'the pane still draws a drafting button')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 1, 'the canvas row does not draw the start field')
  assertEqual(await ctx.count('[data-pg="frame-draft"]'), 1, 'the canvas row does not draw the drafting button')
})

/* ------------------------------------------------------------------ */
/* 5. the plugin entry: overlay, index and launcher pill               */
/* ------------------------------------------------------------------ */

/* Everything above this line renders `Canvas` and `Inspector` directly. The 18
 * buttons in `client.js` are in neither: they are the overlay's chrome, the plan
 * index, and the pill beside the composer. `?view=launcher` boots the real entry
 * through its own `apply`, so these checks press the shipped buttons against a
 * fake host and read what the host was asked to do. */

check('launcher', 'the overlay opens on the attached plan and closes back to the host', async (ctx) => {
  await ctx.open('view=launcher&launcher=overlay')
  assertEqual(await ctx.count('.pgx-dialog'), 1, 'the overlay dialog did not open')
  assert((await ctx.text('.pgx-head-title')) === 'Graphy Planner', 'the overlay has no title')
  assert((await ctx.count('.pg-root')) === 1, 'the editor did not render inside the overlay')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="overlay-close"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pgx-dialog'), 0, 'Close left the dialog on screen')
})

check('launcher', 'the heading says something the screen does not already say', async (ctx) => {
  /* The heading carried the plan's own title, which the canvas prints again
   * 39px lower in `.pg-bar-title`. Measured at 1280x800 on the review route:
   * `Release the console gate` / `Release the console gate` on the same screen,
   * which is not a heading, it is an echo. What only the heading can say is
   * where the plan lives on disk.
   */
  await ctx.open('view=launcher&launcher=overlay&graph=release-gate-review')
  const seen = await ctx.evaluate(`(function(){
    var sub = document.querySelector('.pgx-head-sub');
    var bar = document.querySelector('.pg-bar-title');
    return { sub: sub ? sub.textContent : null, bar: bar ? bar.textContent : null };
  })()`)
  assert(seen.sub, 'the heading says nothing at all')
  assert(seen.bar, 'the toolbar prints no plan title')
  assert(
    seen.sub !== seen.bar,
    'the heading repeats the title the toolbar already prints: ' + JSON.stringify(seen)
  )
  assert(
    seen.sub.indexOf('/') >= 0 || seen.sub.indexOf('\\') >= 0,
    'the heading does not look like a location: ' + JSON.stringify(seen.sub)
  )
})

check('launcher', 'Close is one call to the store, not to the host', async (ctx) => {
  /* The overlay is local state. A Close that phoned the host would mean the
   * editor cannot be dismissed while the panel is busy, which is the one moment
   * a person most wants it gone. */
  await ctx.open('view=launcher&launcher=overlay')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="overlay-close"]')
  await ctx.sleep(200)
  const methods = await ctx.hostMethods()
  assertEqual(methods.length, 0, `closing called the host (${methods.join(', ')})`)
})

check('launcher', 'the plan index lists stored plans and opens one', async (ctx) => {
  await ctx.open('view=launcher&launcher=pick')
  assertEqual(await ctx.count('.pgx-row'), 2, 'the index did not list both plans')
  assertEqual(await ctx.count('[data-pg="row-open"]'), 2, 'a row is not openable')
  assert((await ctx.text('.pgx-row-title')) === 'Monkey test the CEC release', 'the first row has no title')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="row-open"]')
  await ctx.waitForHost('load')
  const payload = await ctx.lastHostCall('load')
  assertEqual(payload && payload.graphId, 'monkey-testing', 'opening a row asked for the wrong graph')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-root'), 1, 'opening a plan did not paint the editor')
})

check('launcher', 'the index is as tall as the list it shows, and its rows fit', async (ctx) => {
  /* Two defects in one panel. Measured at 1280x800 on the picker with two
   * plans: the dialog was 730px tall for 190px of content, so 506px of it was
   * blank below the buttons — the canvas needs a definite height to fit a plan
   * into, and the list was being given the same. And each row was 784px inside
   * a 760px list, because width:100% plus 11px of padding plus a 1px border is
   * a 784px box in content-box: 24px past the panel edge at every width below
   * 900, and 8px of real horizontal scroll on nothing. */
  await ctx.open('view=launcher&launcher=pick')
  const look = await ctx.evaluate(`(function(){
    var d = document.querySelector('.pgx-dialog');
    var rows = document.querySelectorAll('.pgx-row');
    var list = document.querySelector('.pgx-list');
    var scroll = document.querySelector('.pgx-scroll');
    var actions = document.querySelector('.pgx-scroll > .pgx-actions');
    var box = d.getBoundingClientRect();
    var widest = 0;
    Array.prototype.forEach.call(rows, function (row) {
      widest = Math.max(widest, Math.round(row.getBoundingClientRect().width));
    });
    var foot = (actions || rows[rows.length - 1]).getBoundingClientRect();
    return {
      dialog: Math.round(box.height),
      content: Math.round(foot.bottom - box.top) + 16,
      list: Math.round(list.getBoundingClientRect().width),
      row: widest,
      dead: Math.round(box.bottom - foot.bottom),
      sideways: scroll.scrollWidth - scroll.clientWidth
    };
  })()`)
  assert(look.row <= look.list, `a row is ${look.row - look.list}px wider than the list it sits in`)
  assertEqual(look.sideways, 0, `the panel scrolls sideways by ${look.sideways}px`)
  assert(
    look.dead <= 40,
    `the dialog is ${look.dialog}px tall for ${look.content}px of content, ${look.dead}px of it blank`
  )
  assert(
    Math.abs(look.dialog - look.content) <= 1,
    `the dialog still stands taller than what it holds (${look.dialog} against ${look.content})`
  )
})

check('launcher', 'deleting a plan takes two presses, says so in between, and offers the other answer', async (ctx) => {
  const labelOf = () =>
    ctx.evaluate('(document.querySelector(\'[data-pg="row-del"]\').getAttribute("aria-label") || "")')
  const rows = () => ctx.count('.pgx-row')
  await ctx.open('view=launcher&launcher=pick')
  const label = await labelOf()
  assert(label.indexOf('Monkey test the CEC release') > 0,
    'two rows would give a screen reader the same name: ' + label)
  assert(label.indexOf('Delete: ') === 0, 'the delete control does not say what it does: ' + label)
  assertEqual(await ctx.count('[data-pg="row-del-cancel"]'), 0,
    'the row offers a way out of a question it has not asked')

  /* The glyph this control used to print is the one the dialog puts in its
   * corner to close it: measured, both said `×`, 24px each, one of them
   * destructive. A row in a list of plans can afford the word, and the word is
   * what the accessible name already said. */
  const resting = await ctx.evaluate(`(function(){
    var del = document.querySelector('[data-pg="row-del"]');
    var close = document.querySelector('[data-pg="overlay-close"]');
    var box = del.getBoundingClientRect();
    return JSON.stringify({
      text: del.textContent.trim(),
      close: close ? close.textContent.trim() : null,
      w: Math.round(box.width),
      h: Math.round(box.height)
    });
  })()`)
  const rest = JSON.parse(resting)
  assertEqual(rest.text, 'Delete', `the destructive row control reads ${JSON.stringify(rest.text)}`)
  assert(rest.text !== rest.close,
    `the row deletes with the same glyph the dialog closes with (${rest.close})`)
  assert(rest.w >= 24 && rest.h >= 24, `the delete control is ${rest.w}x${rest.h}, under the 24px floor`)

  await ctx.clearHostCalls()
  await ctx.click('[data-pg="row-del"]')
  await ctx.sleep(150)
  assertEqual((await ctx.hostMethods()).indexOf('discard'), -1, 'one press deleted a plan')
  const armed = await labelOf()
  assert(armed.indexOf('Delete for good: ') === 0,
    'the second press is not distinguishable from the first: ' + armed)
  const armedText = await ctx.evaluate('document.querySelector(\'[data-pg="row-del"]\').textContent.trim()')
  assert(armedText !== rest.text && armedText.indexOf('Delete') === 0,
    `the armed row reads ${JSON.stringify(armedText)} beside a resting ${JSON.stringify(rest.text)}`)

  /* The question used to have one answer: press the same row again. A reader
   * who changed their mind could only leave the index, which costs the list. */
  assertEqual(await ctx.count('[data-pg="row-del-cancel"]'), 1, 'the armed row offers no way to put the arm down')
  const cancel = await ctx.evaluate(`(function(){
    var button = document.querySelector('[data-pg="row-del-cancel"]');
    var box = button.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(box.width), h: Math.round(box.height), text: button.textContent });
  })()`)
  const cancelBox = JSON.parse(cancel)
  assertEqual(cancelBox.text, 'Cancel', `the way out is labelled ${JSON.stringify(cancelBox.text)}`)
  assert(cancelBox.h >= 24, `the way out is ${cancelBox.w}x${cancelBox.h}, under the 24px floor`)
  await ctx.click('[data-pg="row-del-cancel"]')
  await ctx.sleep(150)
  assertEqual(await ctx.count('[data-pg="row-del-cancel"]'), 0, 'cancelling left the row armed')
  assertEqual(await rows(), 2, 'cancelling removed a plan')
  assert((await labelOf()).indexOf('Delete: ') === 0, 'cancelling left the row still asking to delete')
  assertEqual((await ctx.hostMethods()).indexOf('discard'), -1, 'cancelling discarded a plan')

  await ctx.click('[data-pg="row-del"]')
  await ctx.sleep(150)
  await ctx.click('[data-pg="row-del"]')
  await ctx.waitForHost('discard')
  const payload = await ctx.lastHostCall('discard')
  assertEqual(payload && payload.graphId, 'monkey-testing', 'the wrong plan was discarded')
})

check('launcher', 'the first screen says what a plan is and where Graphy is turned on', async (ctx) => {
  /* The empty state said "Turn the mode on and ask for a plan, or open a stored
   * graph." -- a place to turn it on that was never named, and no definition of
   * the one concept the product exists to explain. Measured on that revision:
   * twelve words, none of which a new reader could act on. The substitution
   * drops "plan graph" for "plan" everywhere the sentence reaches the screen.
   * Both halves are asserted so a rewording cannot drift back into a dead end. */
  await ctx.open('view=launcher&launcher=empty')
  const headline = await ctx.text('.pgx-note')
  const detail = await ctx.text('.pgx-detail')
  assertEqual(headline.trim(), 'No plans yet.', `the empty headline is not the table sentence: ${headline}`)
  assert(/steps an agent will take/i.test(detail), `the first screen does not say what a plan is: ${detail}`)
  assert(/in the composer/i.test(detail), `the first screen says to turn the mode on nowhere: ${detail}`)
  assertEqual(await ctx.count('[data-pg="note-primary"]'), 1, 'the first screen offers no way to start')
})

check('launcher', 'New plan submits a fresh draft and opens it', async (ctx) => {
  await ctx.open('view=launcher&launcher=empty')
  assertEqual(await ctx.count('[data-pg="note-primary"]'), 1, 'the empty state offers no way to start')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="note-primary"]')
  await ctx.waitForHost('submit')
  const payload = await ctx.lastHostCall('submit')
  const graph = payload && payload.graph
  assert(graph && Array.isArray(graph.nodes) && graph.nodes.length >= 1, 'the draft submitted has no steps')
  await ctx.sleep(360)
  assertEqual(await ctx.count('.pg-root'), 1, 'the new plan did not open in the editor')
  /* Opening *a* canvas is not opening *the* plan. The fixture used to answer a
   * load of `submitted-plan` with the seven-step graph it already held, so the
   * editor opened somebody else's plan and this check, which only counted
   * `.pg-root`, could not tell. */
  assertEqual(await ctx.count('.pg-node'), 1, 'the editor opened a plan the person did not just make')
  assertEqual(await ctx.text('.pg-node-title'), 'New step', 'the opened plan is not the draft that was submitted')
})

check('launcher', 'a load the host refuses says which plan is gone, and offers no retry that cannot work', async (ctx) => {
  await ctx.open('view=launcher&launcher=error')
  /* The fixture answers the way the real host does. `load` can only return
   * `PLAN_GRAPH_NOT_FOUND` or `PLAN_GRAPH_NO_SESSION` — never `INVALID`, which
   * is reserved for a graph that failed validation on the way in — and its
   * details carry `{graphId, dir}`, not a problem count. An earlier version of
   * this fixture invented an INVALID-with-a-count refusal, so the check was
   * asserting against a reply the product cannot produce. */
  const headline = await ctx.text('.pgx-note')
  assert(/no longer exists/i.test(headline), `the note did not name the refusal: ${headline}`)
  const body = await ctx.text('.pgx-dialog')
  assert(/deleted-elsewhere/.test(body), `the host's own sentence was dropped: ${body}`)
  /* The headline must be the table's sentence and nothing else: the overlay
   * used to build the key itself and fill `{revision}` with the revision the
   * tab was on, which is the STALE number, so a stale-revision refusal said
   * "Revision 3 is no longer current" while the file was at 9. */
  assertEqual(headline.trim(), 'That plan graph no longer exists on disk.', 'the headline is not the table sentence')
  assert(!/\{count\}|\[object Object\]/.test(body), `a raw template or object reached the screen: ${body}`)
  /* Measured before this assertion existed: pressing `Try again` here reissued
   * `state` and `load` and painted the same two sentences back, because the
   * refusal is that the file is gone. A retry that repeats the answer it just
   * gave is a control that cannot act, which is the defect every other note in
   * this file is checked against. The empty list keeps its retry -- there the
   * read can genuinely answer differently -- so this pins the rule rather than
   * a blanket removal. */
  assertEqual(await ctx.count('[data-pg="note-retry"]'), 0, 'a refusal that says the plan is gone still offers a retry')
  assertEqual(await ctx.count('[data-pg="note-close"]'), 1, 'the refusal leaves no way out of the overlay')
  await ctx.open('view=launcher&launcher=empty')
  assertEqual(await ctx.count('[data-pg="note-retry"]'), 1, 'an empty list lost the retry that can succeed')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="note-retry"]')
  await ctx.waitForHost('list')
})

check('launcher', 'the pill reads its state and sends the command that matches it', async (ctx) => {
  await ctx.open('view=launcher&launcher=pill')
  const on = '[data-pg="launcher-switch"]'
  assertEqual(await ctx.count(on), 1, 'the switch is not rendered')
  assertEqual(
    await ctx.evaluate(`document.querySelector('${on}').getAttribute('aria-pressed')`),
    'true',
    'an armed session does not read as pressed'
  )
  assert(/Active for this session/.test(await ctx.evaluate(`document.querySelector('${on}').title`)),
    'the armed pill does not say what it is')
  await ctx.clearHostCalls()
  await ctx.click(on)
  await ctx.waitForHost('command')
  let sent = await ctx.lastHostCall('command')
  assertEqual(sent && sent.command, '/graphy off', 'an armed pill did not send the off command')

  await ctx.open('view=launcher&launcher=pill&armed=0')
  assertEqual(
    await ctx.evaluate(`document.querySelector('${on}').getAttribute('aria-pressed')`),
    'false',
    'an unarmed session reads as pressed'
  )
  await ctx.clearHostCalls()
  await ctx.click(on)
  await ctx.waitForHost('command')
  sent = await ctx.lastHostCall('command')
  assertEqual(sent && sent.command, '/graphy', 'an unarmed pill did not send the on command')
})

check('launcher', 'the inline Plan tab renders the editor and Close leaves the tab', async (ctx) => {
  await ctx.open('view=launcher&launcher=view')
  assertEqual(await ctx.count('.pgx-embed'), 1, 'the inline view is not laid out inline')
  assertEqual(await ctx.count('.pgx-scrim'), 0, 'the inline view painted an overlay scrim')
  assertEqual(await ctx.count('.pg-root'), 1, 'the inline view did not render the editor')
  /* Inline means the host's own chrome owns Close: the button is absent and the
   * component reports upward instead of closing itself. */
  assertEqual(await ctx.count('[data-pg="overlay-close"]'), 0, 'the inline view drew the overlay Close')
})

check('launcher', 'the Plan tab takes the composer room and gives it back', async (ctx) => {
  /* The plugin hides the composer by keying a rule on `body.pg-view-open` and
   * the one attribute the platform publishes beside it. The demo page had no
   * composer seat at all, so for as long as the rule existed nothing measured
   * it: a stylesheet can be right and still be untested when the element it
   * names is never in the document. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.display('[data-composer-seat]'), 'block', 'the plain editor already hid the composer')
  await ctx.open('view=launcher&launcher=view')
  assertEqual(await ctx.display('[data-composer-seat]'), 'none', 'the Plan tab left the composer in place')
  /* And hands it back: the marker is the tab's, so leaving it has to clear it
   * or the composer stays hidden for the rest of the session. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  assertEqual(await ctx.display('[data-composer-seat]'), 'block', 'the composer never came back')
})

check('launcher', 'leaving the Plan tab with unsaved work asks first', async (ctx) => {
  /* The tab cannot be closed, so the editor drew no Close at all — and Escape
   * inside it left the tab on the first press and dropped the working copy.
   * Measured: eight cards, one Escape, `openView` on the host, and coming back
   * painted the seven the file still had. The dialog had been asking since
   * `cee976f`; the tab never got the same rule. */
  await ctx.open('view=launcher&launcher=view')
  await ctx.click('[data-pg="add-node"]')
  const added = await ctx.count('.pg-node')
  /* Escape is heard by the canvas root, so the canvas has to hold the keyboard
   * — adding a step puts the caret in its instruction box on purpose. */
  await ctx.key('Escape')
  const spot = await ctx.emptyPoint()
  await ctx.clickAt(spot.x, spot.y)
  await ctx.clearHostCalls()
  await ctx.key('Escape')
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pgx-embed'), 1, 'Escape left the tab on the first press')
  assertEqual(await ctx.count('[data-pg="overlay-close-confirm"]'), 1, 'Escape did not ask')
  const label = await ctx.text('[data-pg="overlay-close-confirm"]')
  assertEqual(label, 'Discard changes and leave', 'the tab offered to "close" something it cannot close')
  let reached = (await ctx.hostMethods()).indexOf('openView') >= 0
  assert(!reached, 'the armed press still reached the host')
  /* Nothing was lost while the question was on screen, and the button is the
   * only thing that answers it. */
  assertEqual(await ctx.count('.pg-node'), added, 'the working copy went while the question was open')
  await ctx.click('[data-pg="overlay-close-confirm"]')
  await ctx.waitForHost('openView')
})

check('launcher', 'the index has its own new plan and refresh, and Refresh re-reads', async (ctx) => {
  /* `index-new` and `note-primary` are two different buttons that start the
   * same draft — one on the list, one on the empty note. Pressing only the note
   * version would leave the list's button untested while the host call looked
   * identical, which is exactly the kind of gap a recorded call cannot reveal
   * and a hook-by-hook walk can. */
  await ctx.open('view=launcher&launcher=pick')
  assertEqual(await ctx.count('[data-pg="index-new"]'), 1, 'the index offers no new plan')
  assertEqual(await ctx.count('[data-pg="index-refresh"]'), 1, 'the index offers no refresh')
  /* On the list there is nothing to load, so a refresh re-reads the list rather
   * than fetching a graph — asserting `load` here would demand a call the screen
   * has no reason to make. */
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="index-refresh"]')
  await ctx.waitForHost('list')
  assertEqual(await ctx.count('.pgx-row'), 2, 'refreshing the list lost the plans')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="index-new"]')
  await ctx.waitForHost('submit')
  await ctx.sleep(260)
  assertEqual(await ctx.count('.pg-root'), 1, 'the new plan from the list did not open')
})

check('launcher', 'Close on the empty note closes without touching the host', async (ctx) => {
  await ctx.open('view=launcher&launcher=empty')
  assertEqual(await ctx.count('[data-pg="note-close"]'), 1, 'the note has no close control')
  await ctx.clearHostCalls()
  await ctx.click('[data-pg="note-close"]')
  await ctx.sleep(220)
  assertEqual(await ctx.count('.pgx-dialog'), 0, 'Close left the dialog on screen')
  assertEqual((await ctx.hostMethods()).length, 0, 'closing the note called the host')
})

/* ------------------------------------------------------------------ */
/* 6. narrow windows                                                  */
/* ------------------------------------------------------------------ */

check('layout', 'a 1280px window still shows the whole plan', async (ctx) => {
  /* The measured defect this guards: with a hard 336px side pane and no media
   * queries, the fit bottomed out at its 55% legibility floor and the tail of
   * a seven-card plan sat behind the pane. Sizes are checked in the order a
   * person meets them, and every one asks the same question — is any card
   * outside the viewport? */
  await ctx.open('view=launcher&launcher=overlay')
  const hidden = () =>
    ctx.evaluate(`(function(){
      var view = document.querySelector('.pg-viewport');
      if (!view) return -1;
      var box = view.getBoundingClientRect();
      var cards = document.querySelectorAll('.pg-node');
      var out = 0;
      for (var i = 0; i < cards.length; i += 1) {
        var r = cards[i].getBoundingClientRect();
        if (r.right <= box.left + 1 || r.left >= box.right - 1) out += 1;
      }
      return out;
    })()`)
  await ctx.resize(1440, 900)
  assertEqual(await hidden(), 0, 'at 1440px every card is outside or clipped')
  await ctx.resize(1280, 800)
  const at1280 = await hidden()
  assert(at1280 <= 1, `${at1280} of 7 cards are off screen in a 1280px window`)
})

check('layout', 'the off-screen notice comes and goes with the geometry it describes', async (ctx) => {
  /* `README.md` said a seven-step plan cannot be shown "below about 1300px".
   * Measured on this route, at 900x800 the viewport is 53px short and the notice
   * is there; at 950 it is 3px, below the notice's threshold; at 1024 the plan
   * fits with room and the notice is gone. The notice is not decoration, so both
   * answers are pinned — a standing apology is as wrong as a silent crop. */
  const look = async (width, height) => {
    await ctx.resize(width, height)
    await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
    return ctx.evaluate(`(function(){
      var view = document.querySelector('.pg-viewport');
      return {
        notice: document.querySelectorAll('[data-pg="clipped"]').length,
        over: view === null ? -1 : Math.round(view.scrollWidth - view.clientWidth)
      };
    })()`)
  }
  const cut = await look(900, 800)
  assertEqual(cut.notice, 1, 'a 900px window cuts the plan and says nothing about it')
  assert(cut.over > 40, `the viewport is only ${cut.over}px short at 900, so the notice proves nothing`)
  const fits = await look(1024, 800)
  assertEqual(fits.notice, 0, 'a 1024px window fits the plan and still carries the notice')
})

check('layout', 'a narrow window stacks the pane, or covers the canvas when there is no height', async (ctx) => {
  /* Below 960px there is no width left to give the canvas, so the pane moves
   * under it — and below 830px of height even that stops working: measured at
   * 900x800 the split gave the canvas 229px and the pane 346px with 63px of
   * the step under the fold, at 760x700 189 and 286 with 123px hidden. So the
   * stacked band has two answers, by height: stacked while both halves fit,
   * a sheet over the canvas when they do not. All three geometries are
   * asserted, because a rule that only ever stacks is a rule that never had a
   * height to read. */
  await ctx.open('view=node&graph=monkey-testing&node=triage')
  const geometry = async () => (await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport').getBoundingClientRect();
    var side = document.querySelector('.pg-side').getBoundingClientRect();
    var sideEl = document.querySelector('.pg-side');
    return { vpW: Math.round(view.width), vpH: Math.round(view.height),
             sideW: Math.round(side.width), sideH: Math.round(side.height),
             sideTop: Math.round(side.top), viewTop: Math.round(view.top),
             sideScroll: sideEl.scrollHeight - sideEl.clientHeight,
             sideBelow: side.top >= view.bottom - 1,
             covers: side.top <= view.top + 1 && side.height >= view.height - 1 };
  })()`))
  await ctx.resize(1280, 800)
  const wide = await geometry()
  assert(!wide.sideBelow, 'at 1280px the pane is already stacked')
  assert(wide.vpW > wide.sideW, 'at 1280px the canvas is not wider than the pane')

  /* 900x860 is the band the fraction used to get wrong: the pane was 382px
   * over a 408px step and the connect picker was cut in half at the fold. */
  await ctx.resize(900, 860)
  const tall = await geometry()
  assert(tall.sideBelow, 'at 900x860 the pane is still beside the canvas')
  assert(tall.vpW > 500, `at 900x860 the canvas is only ${tall.vpW}px wide`)
  /* The cap is no longer a fraction of the body: 60% of 635 is 381, which cut
   * a 408px step mid-control. It is now min(body - 200, 420). */
  assert(tall.sideH >= 419, `at 900x860 the pane got ${tall.sideH}px, short of the 420px cap`)

  await ctx.resize(820, 700)
  const short = await geometry()
  assert(short.covers, `at 820x700 the pane starts at ${short.sideTop} over a canvas starting at ${short.viewTop}`)
  assert(short.sideH >= short.vpH - 1,
    `at 820x700 the pane is ${short.sideH}px over a ${short.vpH}px canvas`)

  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'a stacked pane is capped by the canvas floor, not by a fraction', async (ctx) => {
  /* The cap was 60% of the body, which is a number chosen for one window shape
   * and applied to every other. Measured on the review route at 900x860: body
   * 635, cap 381, and the step's own connect picker cut in half at the fold.
   * The pane now takes what is left after the canvas keeps 200px, up to 420:
   * 420 here, with the canvas at 226. Below 620px of body the fraction is the
   * tighter bound and still wins, which is why the sheet band starts at 830.
   * The body is 730 since the goal row stopped taking a band off every screen;
   * 60% of that is 438, still past the 420 cap, so this window still measures
   * the cap rather than the fraction. */
  await ctx.open('view=canvas&graph=release-gate-review')
  await ctx.resize(900, 860)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(220)
  const look = await ctx.evaluate(`(function(){
    var side = document.querySelector('.pg-side');
    var body = document.querySelector('.pg-body');
    return { bodyH: Math.round(body.getBoundingClientRect().height),
             sideH: Math.round(side.getBoundingClientRect().height),
             scroll: side.scrollHeight - side.clientHeight,
             cap: getComputedStyle(side).maxHeight };
  })()`)
  assert(look.bodyH > 700 && look.bodyH < 800,
    `the body is ${look.bodyH}px, which does not exercise the fraction`)
  assert(look.sideH >= 400, `the pane got ${look.sideH}px of a ${look.bodyH}px body`)
  assert(look.scroll === 0, `the pane's own step scrolls ${look.scroll}px under a 400px fold`)
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'the height the split starts at still leaves a canvas worth having', async (ctx) => {
  /* A breakpoint is a cliff by construction, so the only question worth a
   * check is whether both sides of the cliff are usable. Below 960 wide and
   * 830 tall the pane is stacked above the canvas; one pixel taller and it is
   * a column beside it. Both shapes are honest, so the numbers are pinned
   * instead of the code being rebalanced: on the stacked side the canvas keeps
   * its 120px floor and the pane sits entirely above it; one pixel taller and
   * the old stacked split returns, canvas above and pane below, which keeps
   * 190px. Lowering the band turns the 830 row into that split and this check
   * reports it. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  const seam = async () => (await ctx.evaluate(`(function(){
    var side = document.querySelector('.pg-side');
    var view = document.querySelector('.pg-viewport').getBoundingClientRect();
    var box = side.getBoundingClientRect();
    return {
      view: Math.round(view.height),
      side: Math.round(box.height),
      pos: getComputedStyle(side).position,
      above: box.bottom <= view.top + 1,
      below: box.top >= view.bottom - 1,
      hscroll: document.documentElement.scrollWidth - window.innerWidth
    };
  })()`))
  await ctx.resize(900, 830)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(240)
  const stacked = await seam()
  assert(stacked.pos === 'static' && stacked.above, `at 900x830 the pane is ${stacked.pos} beside the canvas, not above it`)
  assert(stacked.view >= 120, `at 900x830 the canvas is only ${stacked.view}px tall`)
  assert(stacked.hscroll === 0, `at 900x830 the page scrolls ${stacked.hscroll}px sideways`)

  await ctx.resize(900, 831)
  await ctx.sleep(240)
  const column = await seam()
  assert(column.below, 'at 900x831 the pane is not under the canvas')
  assert(column.view >= 190, `at 900x831 the canvas is only ${column.view}px tall`)
  assert(column.hscroll === 0, `at 900x831 the page scrolls ${column.hscroll}px sideways`)
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'a phone-sized window still renders a usable editor', async (ctx) => {
  /* The measured worst case before the fix: at 390px the fixed pane filled the
   * dialog and `.pg-viewport` measured 0px wide, so every card was outside a
   * viewport with no area. "Usable" here is deliberately modest — the canvas
   * has width, the toolbar controls still work, and nothing overflows the
   * dialog sideways. */
  await ctx.open('view=canvas&graph=monkey-testing')
  await ctx.resize(390, 844)
  const phone = await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport');
    var root = document.querySelector('.pg-root');
    var viewBox = view.getBoundingClientRect();
    return { vpW: Math.round(viewBox.width), vpH: Math.round(viewBox.height),
             overflowX: root.scrollWidth - root.clientWidth };
  })()`)
  assert(phone.vpW > 200, `at 390px the canvas is only ${phone.vpW}px wide`)
  assert(phone.vpH > 160, `at 390px the canvas is only ${phone.vpH}px tall`)
  assert(phone.overflowX <= 2, `at 390px the editor overflows sideways by ${phone.overflowX}px`)
  /* Two floating chips in a 390px canvas will collide unless something moves.
   * Measured before the fix: the hint and the legend overlapped by 2169px², so
   * the hint's own words were half-hidden by the legend's rows. */
  const chips = await ctx.evaluate(`(function(){
    var hint = document.querySelector('[data-pg="clipped"]');
    var legend = document.querySelector('.pg-legend') || document.querySelector('.pg-legend-tab');
    if (!hint || !legend) return { both: false, overlap: 0 };
    var a = hint.getBoundingClientRect();
    var b = legend.getBoundingClientRect();
    var w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    var h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return { both: true, overlap: Math.round(w * h) };
  })()`)
  assertEqual(chips.overlap, 0, 'at 390px the overflow hint is covered by the legend')
  const before = await ctx.count('.pg-node')
  await ctx.click('[data-pg="add-node"]')
  assertEqual(await ctx.count('.pg-node'), before + 1, 'at 390px Add node did nothing')
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'a phone shows the step above the canvas, and neither is inert', async (ctx) => {
  /* Below 560 the pane used to be a sheet over the whole body, and the canvas
   * behind it was `inert`: measured at 390x844 a 409px step covered all 676px
   * of canvas and 267px of the sheet was empty background. A half-covered strip
   * was measured and rejected too - it would leave controls visible that the
   * keyboard cannot reach. The shipped shape is a sibling: the step takes what
   * its content needs, capped so the canvas keeps 120px, and both stay live. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.resize(390, 844)
  const heightOf = async () => (await ctx.box('.pg-viewport')).height
  const before = await heightOf()
  assert(before >= 300, `at 390 the canvas starts at only ${before}px`)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-side'), 1, 'picking a step on a phone opened no pane')
  const shape = await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport');
    var side = document.querySelector('.pg-side');
    var v = view.getBoundingClientRect();
    var s2 = side.getBoundingClientRect();
    var root = document.querySelector('.pg-root');
    return {
      view: { top: Math.round(v.top), height: Math.round(v.height) },
      side: { top: Math.round(s2.top), height: Math.round(s2.height), bottom: Math.round(s2.bottom) },
      share: Math.max(0, Math.min(v.bottom, s2.bottom) - Math.max(v.top, s2.top)),
      inert: view.hasAttribute('inert'),
      overflowX: root.scrollWidth - root.clientWidth
    };
  })()`)
  assertEqual(shape.share, 0, `the step covers ${Math.round(shape.share)}px of the canvas`)
  assert(shape.side.height < before, 'the step did not take room from the layout at all')
  assert(shape.view.height >= 120, `the canvas kept only ${shape.view.height}px under the step`)
  assert(shape.side.bottom <= shape.view.top + 1, 'the step is not above the canvas')
  assert(!shape.inert, 'the canvas is inert with nothing over it')
  assert(shape.overflowX <= 2, `the step overflows sideways by ${shape.overflowX}px`)
  await ctx.click('[data-pg="pane-close"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-side'), 0, 'the step has no way out on a phone')
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'the way out of the sheet cannot be scrolled off it', async (ctx) => {
  /* The sheet took the identity row and its close button off the top on the
   * first page of scrolling: measured, the button was at y=310 in a sheet that
   * starts at 299 only because it had just been pinned — before the rule it
   * went to y=-46 and the only way out of the sheet was the hardware back
   * gesture. The row is sticky below 560, so the way out stays put while the
   * step is read to the bottom. The step is opened to its full details first:
   * with the goal row gone from the bar the sheet now has 472px for a 408px
   * step, so a collapsed step leaves nothing to scroll and proves nothing. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.resize(360, 640)
  await ctx.click('.pg-node[data-node-id="brief"]')
  await ctx.sleep(250)
  await ctx.click('[data-pg="more-toggle"]')
  await ctx.sleep(250)
  const look = await ctx.evaluate(`(function(){
    var side = document.querySelector('.pg-side');
    var close = document.querySelector('[data-pg="pane-close"]');
    side.scrollTop = side.scrollHeight;
    var s = side.getBoundingClientRect();
    var c = close.getBoundingClientRect();
    return {
      scrolled: Math.round(side.scrollTop),
      sheetTop: Math.round(s.top),
      sheetBottom: Math.round(s.bottom),
      closeTop: Math.round(c.top),
      closeBottom: Math.round(c.bottom)
    };
  })()`)
  assert(look.scrolled > 140, `the sheet had nothing to scroll, so nothing was proven (${look.scrolled}px)`)
  assert(look.closeTop >= look.sheetTop - 0.5 && look.closeBottom <= look.sheetBottom + 0.5,
    `after ${look.scrolled}px of scrolling the close button sits at ${look.closeTop}-${look.closeBottom}, ` +
    `outside a sheet that runs ${look.sheetTop}-${look.sheetBottom}`)
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'the ⋯ menu keeps only what a phone cannot do another way', async (ctx) => {
  /* The menu's first four rows each carried a chord — Ctrl+Z, Ctrl+Shift+Z, 0,
   * L — in a 56px column, and a row of two 15% zoom steps sat under them. A
   * phone has none of those keys and pinches the canvas it is looking at, so
   * below 560 the chords and the zoom row both go: measured, the menu is 131px
   * with four actions instead of 159px with six. At 1280 all six are back.
   *
   * The legend row is the fifth action and stays at every width: hiding the
   * panel is a view action with no chord and no other way in, so a phone keeps
   * it while the four chords away. `Edit goal` is the sixth and stays for the
   * same reason — the goal row is not on the bar until it is asked for, so on
   * a phone the menu is the only door to it. */

  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.resize(1280, 800)
  await ctx.click('[data-pg="more"]')
  await ctx.sleep(160)
  const look = async () => (await ctx.evaluate(`(function(){
    var keys = [].slice.call(document.querySelectorAll('.pg-menu-key'));
    var row = document.querySelector('.pg-menu-row');
    var zoomIn = document.querySelector('[data-pg="zoom-in"]');
    function vis(el){ return !!el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 }
    return {
      keys: keys.filter(function (k) { return k.getBoundingClientRect().width > 0 }).length,
      items: document.querySelectorAll('.pg-menu-item').length,
      zoom: vis(row) && vis(zoomIn),
      height: Math.round(document.querySelector('.pg-menu').getBoundingClientRect().height)
    };
  })()`))
  const wide = await look()
  assertEqual(wide.keys, 4, `the menu at 1280 named ${wide.keys} keys instead of four`)
  assert(wide.zoom === true, 'the zoom row is missing from the menu at 1280')
  await ctx.resize(390, 844)
  await ctx.sleep(200)
  const narrow = await look()
  assertEqual(narrow.keys, 0, `the menu on a phone still named ${narrow.keys} keys`)
  assertEqual(narrow.items, 6, `the menu lost its rows as well, ${narrow.items} left`)
  assertEqual(await ctx.count('[data-pg="goal-edit"]'), 1,
    'a phone has no way left to reach the goal')
  assertEqual(await ctx.count('[data-pg="legend-visibility"]'), 1,
    'a phone has no way left to hide the legend')
  assert(narrow.zoom === false, 'the zoom row is still in the menu on a phone that can pinch')
  assert(narrow.height < wide.height - 20,
    `the menu is ${narrow.height}px on a phone and ${wide.height}px on a desktop, so nothing was saved`)
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('inspector', 'the two disclosures in the pane are drawn the same way', async (ctx) => {
  /* Expand with AI was a bordered box around a single row, and More four
   * lines under it was a bare row: the same gesture at the same rank drawn
   * two ways 8px apart. Measured before, the box was 42px tall in a 1px
   * border at a 13px font, against 28px at 11px with no border. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  const look = await ctx.evaluate(`(function(){
    function m(sel){
      var el = document.querySelector(sel);
      if (!el) return null;
      var cs = getComputedStyle(el), r = el.getBoundingClientRect();
      return { h: Math.round(r.height), border: parseFloat(cs.borderTopWidth),
               size: parseFloat(cs.fontSize), weight: cs.fontWeight,
               color: cs.color, pad: cs.paddingTop };
    }
    return { ai: m('.pg-insp-ai-toggle'), more: m('.pg-insp-more-toggle'),
             box: m('.pg-insp-ai') };
  })()`)
  assert(look.ai && look.more, 'a disclosure is missing from the pane')
  assertEqual(look.ai.h, look.more.h, 'the two disclosures are different heights')
  assertEqual(look.ai.border, look.more.border, 'only one of them is boxed')
  assertEqual(look.ai.size, look.more.size, 'the two disclosures are set at different sizes')
  assertEqual(look.ai.weight, look.more.weight, 'only one of them is bold')
  assertEqual(look.ai.color, look.more.color, 'the two disclosures are different colours')
  assertEqual(look.box.border, 0, 'the AI block still paints a box around its own row')
})

check('inspector', 'both pane disclosures read as the controls they are', async (ctx) => {
  /* Both toggles laid their words and their caret out with `space-between`
   * across the whole 277px pane, so a caret sat 200-odd pixels from the words
   * it belonged to and the row read as two ends of a line rather than as one
   * control. Neither had a hover state either, so a 100%-wide button looked
   * exactly like the plain `Connections` heading below it. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  const look = await ctx.evaluate(`(function(){
    function parts(toggleSel, caretSel){
      var b = document.querySelector(toggleSel);
      if (!b) return null;
      var caret = b.querySelector(caretSel);
      var label = b.firstElementChild;
      if (!caret || !label) return null;
      var cs = getComputedStyle(b);
      /* Chrome normalises flex-start to flow-start here, so compare the meaning
       * rather than the spelling. */
      var justify = cs.justifyContent === 'flow-start' ? 'flex-start' : cs.justifyContent;
      return { gap: Math.round(caret.getBoundingClientRect().left - label.getBoundingClientRect().right),
               cursor: cs.cursor, justify: justify };
    }
    function hasHover(cls){
      var found = false;
      [].slice.call(document.styleSheets).forEach(function (sheet) {
        var rules;
        try { rules = sheet.cssRules; } catch (err) { return; }
        [].slice.call(rules || []).forEach(function (rule) {
          if (rule && rule.selectorText && rule.selectorText.indexOf('.' + cls + ':hover') >= 0) found = true;
        });
      });
      return found;
    }
    return { ai: parts('.pg-insp-ai-toggle', '.pg-insp-ai-caret'),
             more: parts('.pg-insp-more-toggle', '.pg-insp-caret'),
             aiHover: hasHover('pg-insp-ai-toggle'), moreHover: hasHover('pg-insp-more-toggle') };
  })()`)
  assert(look.ai && look.more, 'a disclosure is missing from the pane')
  assert(look.ai.gap >= 0 && look.ai.gap < 12, `the AI caret sits ${look.ai.gap}px from the word it belongs to`)
  assert(look.more.gap >= 0 && look.more.gap < 12, `the details caret sits ${look.more.gap}px from its word`)
  assertEqual(look.ai.justify, 'flex-start', 'the AI row still pushes its two ends apart')
  assertEqual(look.more.justify, 'flex-start', 'the details row still pushes its two ends apart')
  assertEqual(look.ai.cursor, 'pointer', 'the AI disclosure does not say it can be pressed')
  assertEqual(look.more.cursor, 'pointer', 'the details disclosure does not say it can be pressed')
  assert(look.aiHover, 'hovering the AI disclosure changes nothing')
  assert(look.moreHover, 'hovering the details disclosure changes nothing')
})

check('inspector', 'every control that opens something answers the pointer', async (ctx) => {
  /* Measured before the fix: the select that picks which step a connection goes
   * to, the select that picks the kind of that connection, and the legend's drag
   * handle all carried a pointer or grab cursor and matched no `:hover` rule at
   * all, so the three controls that behave differently from a plain box were the
   * only ones that did not look different. The sweep reads the rules the page
   * actually shipped, so a hover rule that never matches its element still
   * fails here. Typing targets are left out on purpose: a field shows a caret. */
  const routes = [
    'view=canvas&graph=release-gate-review&layout=raw',
    'view=node&graph=release-gate-review&node=stage',
    'view=launcher&launcher=overlay&graph=monkey-testing',
  ];
  const blind = [];
  let seen = 0;
  for (const route of routes) {
    await ctx.open(route)
    const found = JSON.parse(await ctx.evaluate(`(function(){
      var hover = [];
      [].slice.call(document.styleSheets).forEach(function (sheet) {
        var rules;
        try { rules = sheet.cssRules; } catch (err) { return; }
        [].slice.call(rules || []).forEach(function (rule) {
          var text = (rule && rule.selectorText) || '';
          if (text.indexOf(':hover') < 0) return;
          text.split(',').forEach(function (one) {
            one = one.trim();
            if (one.indexOf(':hover') >= 0) hover.push(one.replace(/:hover/g, ''));
          });
        });
      });
      var out = [];
      [].slice.call(document.querySelectorAll('[data-pg]')).forEach(function (el) {
        var role = el.getAttribute('role') || '';
        var pressable = el.tagName === 'BUTTON' || el.tagName === 'SELECT' ||
          role === 'button' || role === 'menuitem' || role === 'tab';
        if (!pressable || el.disabled) return;
        var box = el.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) return;
        var lit = false;
        hover.forEach(function (sel) {
          try { if (el.matches(sel)) lit = true; } catch (err) {}
        });
        if (!lit) out.push(el.getAttribute('data-pg'));
      });
      return JSON.stringify(out);
    })()`))
    for (const hook of found) blind.push(route.split('&')[0].replace('view=', '') + ':' + hook)
    seen += 1
  }
  assert(seen === routes.length, 'the sweep did not reach every route it names')
  assertEqual(blind.length, 0, 'these controls never react to the pointer: ' + blind.join(', '))
})

check('inspector', 'the draft button waits until a step says something', async (ctx) => {
  /* Measured on a brand-new plan: "Draft start and result" sat beside two empty
   * fields, over the sentence the host itself writes as a placeholder, so the
   * only thing a press could do was fail. It now appears with the first real
   * instruction and not before, which is the same rule as Delete and Save: a
   * control that cannot act is not painted. */
  await ctx.open('view=canvas&graph=blank')
  await ctx.sleep(160)
  assertEqual(await ctx.count('[data-pg="frame-draft"]'), 0,
    'a plan whose only step is the placeholder offered to draft a goal from it')
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 1,
    'the goal row did not open on the plan that has no goal yet')

  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  /* The row is collapsed while a goal is stated, so the button it carries is
   * only on screen once the fields are asked for. */
  await ctx.openGoal()
  await ctx.sleep(200)
  assertEqual(await ctx.count('[data-pg="frame-draft"]'), 1,
    'a plan with written steps lost the button that drafts its goal')

  await ctx.open('view=canvas&graph=blank')
  await ctx.click('.pg-node[data-node-id="start"]')
  await ctx.sleep(220)
  await ctx.fill('#pg-node-start-instruction', 'Check the rig is switched on.')
  await ctx.key('Enter', { ctrl: true })
  await ctx.sleep(280)
  assertEqual(await ctx.count('[data-pg="frame-draft"]'), 1,
    'the draft button never came back once a step said something')
})

check('inspector', 'the review band asks for the goal before it asks for a decision', async (ctx) => {
  /* Measured on the first screen a person meets (graph=blank): the band read
   * "Waiting for your decision. The run has not started." over a plan holding
   * one placeholder step, its note box invited a line that no action could
   * use, and Approve was the loudest enabled control on the screen. A plan
   * with no goal has no decision in it: the band says what is missing, and
   * the decision and its box arrive once the goal is stated and the row that
   * states it is closed. */
  await ctx.open('view=canvas&graph=blank')
  await ctx.sleep(200)
  assertEqual(await ctx.text('.pg-review-pending'), 'Say what this plan is for, then decide.',
    'a plan with no goal still claimed to be waiting for a decision')
  assertEqual(await ctx.count('[data-pg="approve"]'), 0,
    'a plan with no goal offered the decision it cannot support')
  assertEqual(await ctx.count('[data-pg="keep-planning"]'), 0,
    'a plan with no goal offered to send it back')
  assertEqual(await ctx.count('[data-pg="review-note"]'), 0,
    'the note box was still there, with no action left to spend it on')

  /* The goal row is already open here, so the band has nothing to point at.
   * Closed, it is the only way back from this row. */
  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('[data-pg="review-set-goal"]'), 1,
    'with the goal row closed the band offered no way to write a goal')
  await ctx.click('[data-pg="review-set-goal"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('[data-pg="frame-start"]'), 1,
    'the button in the band did not open the goal fields')

  await ctx.fill('[data-pg="frame-start"]', 'The rig is switched on.')
  await ctx.key('Enter')
  await ctx.fill('[data-pg="frame-expected"]', 'A release brief the reviewer can sign.')
  await ctx.key('Enter')
  await ctx.sleep(320)
  /* Both fields are committed, so the goal is stated — but the row is still
   * open, and `Done` is still in sight. The band therefore keeps only its
   * title: a decision over an open form is the second way to finish on one
   * screen. The decision arrives when the row is closed. */
  assertEqual(await ctx.count('[data-pg="approve"]'), 0,
    'the stated goal brought the decision back over the open row')
  assertEqual(await ctx.count('[data-pg="review-note"]'), 0,
    'the stated goal brought the note box back over the open row')
  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(200)
  assertEqual(await ctx.count('[data-pg="approve"]'), 1,
    'closing the row did not bring the decision back')
  assertEqual(await ctx.count('[data-pg="review-note"]'), 1,
    'closing the row did not bring the note box back')
  assertEqual(await ctx.text('.pg-review-pending'), 'Waiting for your decision. The run has not started.',
    'the band kept saying the goal was missing once it was written')
})

check('layout', 'no button in the goal row sits alone on its own line', async (ctx) => {
  /* Two fixtures, because the row spends a line for different reasons in each.
   *
   * `graph=blank` opens with the two fields in edit mode and a 51px `Done`. The
   * reserve meant to keep the button on the second line was sized for exactly
   * that, so this fixture looked right.
   *
   * The read line is the one that broke: its button is a 69px `Edit goal`, and
   * the same reserve — `calc(100% - 62px)` — left 698 + 8 + 69 = 775 inside a
   * 736px row, so the row wrapped anyway and measured 95px at 760 and 960 with
   * the button alone on a third line. A zero basis hands the button's width to
   * flexbox instead of guessing it, and both rows are two lines again.
   *
   * Below 560 the button keeps a line of its own on purpose: measured, sharing
   * it takes a line off the sentence (the value wraps to three) and saves
   * nothing at 360. */
  const rows = [
    {
      name: 'the edit row',
      query: 'view=canvas&graph=blank&layout=raw',
      button: '[data-pg="frame-close"]',
      field: '[data-pg="frame-expected"]',
      /* Below 420 the fields and the button are 8px taller for a thumb: at 390
       * that is 36px of row, while 449 keeps the 107 a mouse row had. */
      height: { 1600: 39, 760: 73, 449: 107, 390: 143 }
    }
  ]
  for (const row of rows) {
    await ctx.open(row.query)
    for (const [w, h] of [[1600, 900], [760, 640], [449, 700], [390, 844]]) {
      await ctx.resize(w, h)
      await ctx.sleep(180)
      const measured = await ctx.evaluate(`(function(){
        var button = document.querySelector(${JSON.stringify(row.button)});
        var field = document.querySelector(${JSON.stringify(row.field)});
        var frame = document.querySelector('.pg-frame');
        if (!button || !field || !frame) return null;
        return {
          buttonY: Math.round(button.getBoundingClientRect().y),
          fieldY: Math.round(field.getBoundingClientRect().y),
          row: Math.round(frame.getBoundingClientRect().height)
        };
      })()`)
      assert(measured, `${row.name} did not render at ${w}`)
      assert(measured.row <= row.height[w],
        `at ${w} ${row.name} grew to ${measured.row}px, past the ${row.height[w]}px it needs`)
      if (w >= 561) {
        assert(Math.abs(measured.buttonY - measured.fieldY) <= 6,
          `at ${w} the button on ${row.name} sits ${measured.buttonY - measured.fieldY}px below the field it belongs to, in a ${measured.row}px row`)
      }
    }
  }
})

check('layout', 'the review band answers beside the box it answers', async (ctx) => {
  /* Measured before: at 760 and 920 the sentence and the note box shared one
   * line and the two answers sat alone on the next, right-aligned, 366px of
   * empty row to their left. At 449 and 390 they were 98 and 67px pills pushed
   * against the right edge, so the hole moved behind a full-width box instead
   * of leaving. Below 940 the sentence takes its own line and the answers sit
   * beside the box they answer; below 560 the box and the answers each take
   * the full width. 960 and wider is unchanged. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  for (const [w, h] of [[1600, 900], [760, 640], [390, 844]]) {
    await ctx.resize(w, h)
    await ctx.sleep(180)
    const measured = await ctx.evaluate(`(function(){
      function box(sel){ var el = document.querySelector(sel); if (!el) return null; var b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width) } }
      var note = box('[data-pg="review-note"]');
      var keep = box('[data-pg="keep-planning"]');
      var approve = box('[data-pg="approve"]');
      var band = box('.pg-review');
      if (!note || !keep || !approve || !band) return null;
      return { note: note, keep: keep, approve: approve, band: band };
    })()`)
    assert(measured, `the review band did not render at ${w}`)
    if (w === 1600) {
      assert(Math.abs(measured.keep.y - measured.note.y) <= 2,
        `at ${w} the answers left the one line the band fits on`)
    } else if (w === 760) {
      assert(Math.abs(measured.keep.y - measured.note.y) <= 2,
        `at ${w} the answers sit on their own line ${measured.keep.y - measured.note.y}px below the box`)
      assert(measured.keep.x >= measured.note.x + measured.note.w,
        `at ${w} the answers are not beside the box: ${measured.keep.x} vs ${measured.note.x + measured.note.w}`)
    } else {
      assert(measured.keep.x <= 14,
        `at ${w} the answers start at x=${measured.keep.x}, leaving ${measured.keep.x}px of empty row to their left`)
      assert(Math.abs(measured.keep.w - measured.approve.w) <= 1,
        `at ${w} the two answers are ${measured.keep.w}px and ${measured.approve.w}px wide`)
      assert(measured.keep.w >= 150,
        `at ${w} the answers shrank to ${measured.keep.w}px`)
    }
  }
})

check('layout', 'the goal is an edit on a phone, not a line of cut prose', async (ctx) => {
  /* It used to be a read line clamped to two lines at 390, so two thirds of a
   * 474px sentence was an ellipsis on a screen with no hover to fetch it. The
   * row is now an edit that is not on the bar at all: measured at 390 the two
   * fields draw 338px and 286px of input, the row costs 107px while it is
   * open (143px on a phone, since the tap rule below raises its fields), and
   * nothing overflows sideways. The sentence handed in has to come
   * back whole, because a field that silently truncates what it stored is the
   * same defect one layer down. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  await ctx.resize(390, 844)
  await ctx.sleep(200)
  assertEqual(await ctx.count('.pg-frame'), 0, 'the goal row is still on the bar at rest')
  await ctx.openGoal()
  await ctx.sleep(160)
  const look = async () => (await ctx.evaluate(`(function(){
    var f = document.querySelector('.pg-frame');
    if (!f) return { open: false };
    var ins = [].slice.call(f.querySelectorAll('.pg-frame-input'));
    var b = f.getBoundingClientRect();
    return {
      open: true,
      height: Math.round(b.height),
      hscroll: f.scrollWidth - f.clientWidth,
      over: [].slice.call(f.querySelectorAll('.pg-frame-field, .pg-frame-input'))
        .filter(function (el) { return el.getBoundingClientRect().right > window.innerWidth + 1; }).length,
      widths: ins.map(function (i) { return Math.round(i.getBoundingClientRect().width) }),
      values: ins.map(function (i) { return i.value })
    };
  })()`))
  const open = await look()
  assert(open.open, 'the menu offers no way into the goal')
  assertEqual(open.widths.length, 2, 'the goal is not two fields')
  assert(open.widths[0] >= 260, `the start field draws ${open.widths[0]}px of a 390px phone`)
  assert(open.widths[1] >= 240, `the expected-result field draws ${open.widths[1]}px of a 390px phone`)
  assertEqual(open.hscroll, 0, 'the goal row scrolls sideways on a phone')
  assertEqual(open.over, 0, 'a goal field reaches past the edge of the window')
  assert(open.height <= 150, `the goal row grew to ${open.height}px on a narrow window`)
  const long =
    'The console gate stays shut until a human reads the release brief and approves it in writing, and the reviewer confirms the rollback path was exercised against the staging cluster in the same week.'
  await ctx.fillAndBlur('[data-pg="frame-start"]', long)
  await ctx.sleep(200)
  const typed = await look()
  assertEqual(typed.values[0], long, 'the field cut the sentence it was handed')
  assert(typed.height <= 150, `one long sentence grew the row to ${typed.height}px`)
  await ctx.click('[data-pg="frame-close"]')
  await ctx.sleep(180)
  assertEqual(await ctx.count('.pg-frame'), 0, 'Done did not take the row off the bar')
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'the goal labels sit on the line their fields do', async (ctx) => {
  /* Measured at 390 before the fix: `Expected result` is a 68px label beside a
   * value that wrapped to two lines, and `align-items:center` centred the label
   * across both — y=166 against a value starting at 156. Ten pixels down is
   * beside the second line, which reads as a label for it. The fields are
   * edits now, so the same question is whether each label shares its input's
   * line: measured, one pixel off at 390, 360 and 1280 alike. */
  await ctx.open('view=canvas&graph=release-gate-review&layout=raw')
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    await ctx.resize(w, h)
    await ctx.sleep(220)
    await ctx.openGoal()
    await ctx.sleep(160)
    const measured = await ctx.evaluate(`(function(){
      var out = [];
      [].forEach.call(document.querySelectorAll('.pg-frame-field'), function (field) {
        var label = field.querySelector('.pg-frame-label');
        var input = field.querySelector('.pg-frame-input');
        if (!label || !input) return;
        var L = label.getBoundingClientRect(), I = input.getBoundingClientRect();
        out.push({
          label: label.textContent,
          off: Math.round(((L.top + L.height / 2) - (I.top + I.height / 2)) * 10) / 10,
          w: Math.round(I.width),
          same: Math.abs((L.top + L.height / 2) - (I.top + I.height / 2)) <= 2
        });
      });
      return out;
    })()`)
    assertEqual(measured.length, 2, 'the goal row has no label and field to compare')
    measured.forEach(function (field) {
      assert(field.same, `at ${w} the "${field.label}" label sits ${field.off}px off its field`)
      assert(field.w >= 240, `at ${w} the "${field.label}" field draws ${field.w}px`)
    })
    await ctx.click('[data-pg="frame-close"]')
    await ctx.sleep(120)
  }
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('layout', 'a stacked step pane shows the whole step, not a peephole of it', async (ctx) => {
  /* The pane is where the work happens, and on a phone it used to show a fourth
   * of it: measured at 449x700 the split gave the pane 169px of a 434px sheet,
   * the instruction box started at 661 and ended at 740, so the one field the
   * pane exists for was under the fold and the sheet opened on its own title.
   * It is a sibling above the canvas now, tall enough for the whole step (its
   * own scroll appears when the content genuinely needs more), and the canvas
   * keeps its floor. */
  await ctx.open('view=node&graph=release-gate-review&node=brief')
  await ctx.resize(449, 700)
  await ctx.sleep(180)
  const m = await ctx.evaluate(`(function(){
    var side = document.querySelector('.pg-side');
    var body = document.querySelector('.pg-body').getBoundingClientRect();
    var box = side.getBoundingClientRect();
    var view = document.querySelector('.pg-viewport').getBoundingClientRect();
    var ta = document.querySelector('.pg-side textarea');
    var r = ta.getBoundingClientRect();
    return {
      direction: getComputedStyle(document.querySelector('.pg-body')).flexDirection,
      pane: Math.round(box.height),
      body: Math.round(body.height),
      content: side.scrollHeight,
      boxBottom: Math.round(r.bottom),
      paneBottom: Math.round(box.bottom),
      inView: r.bottom <= Math.min(box.bottom, window.innerHeight) + 1 && r.height > 20,
      above: box.bottom <= view.top + 1,
      viewport: Math.round(view.height)
    };
  })()`)
  assertEqual(m.direction, 'column', 'the pane is not stacked at this width')
  assert(m.above, 'at 449 the pane is not above the canvas')
  assert(m.pane <= m.body - 120 + 1, `the pane took ${m.pane}px of a ${m.body}px body, leaving the canvas too little`)
  assert(m.content <= m.pane + 2, `the step still needs ${m.content - m.pane}px of scrolling: ${m.content}px in ${m.pane}px`)
  assert(m.inView, `the edit box ends at ${m.boxBottom}px under a pane that ends at ${m.paneBottom}px`)
  assert(m.viewport >= 120, `the canvas was squeezed to ${m.viewport}px`)
})

check('layout', 'the bar holds one row and no control is disabled without a reason', async (ctx) => {
  /* The bar used to wrap wherever the next item did not fit, and the item that
   * did not fit was always the last one: measured at 449 the bar was 81px with
   * `Refresh` alone on a second row. A media query at 385px fixed the routes
   * that carry the review chip and missed the ones that carry a wider status
   * word - a running plan wrapped at 400 and 420 while the review route was
   * still one line at 390. A fixed breakpoint cannot know how wide a chip it is
   * not drawing, so the bar no longer wraps at all and the plan name is what
   * gives ground. This walks the two shapes at five widths.
   *
   * Two ways to give the name more room were measured and rejected, so that
   * the next reader does not spend an afternoon on them. Moving the `Part of
   * this plan is off screen` chip into the bar, which removed the last 9px it
   * overlapped a card by, grew the bar from 45 to 79px at 360 because the chip
   * is the one thing there that cannot shrink. Moving Refresh into the menu
   * would free 55px, but `the view actions are one cluster and the decisions
   * are another` pins it left of Keep planning for the reason recorded there,
   * and a maintenance action earns its space by being one press away. The
   * name keeps its full text in the title attribute for the same reason. */
  const read = `(function(){
    var bar = document.querySelector('.pg-bar');
    var box = bar.getBoundingClientRect();
    var btns = [].slice.call(bar.querySelectorAll('.pg-btn')).filter(function (el) { return el.getBoundingClientRect().width > 0; });
    var rows = {};
    btns.forEach(function (el) { var t = Math.round((el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2); rows[t] = (rows[t] || 0) + 1; });
    var title = document.querySelector('.pg-bar-title');
    return {
      height: Math.round(box.height),
      count: btns.length,
      lonely: Object.keys(rows).filter(function (k) { return rows[k] === 1; }).length,
      outside: btns.filter(function (el) { var r = el.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length,
      disabled: document.querySelectorAll('.pg-root [disabled]').length,
      soft: [].slice.call(document.querySelectorAll('.pg-root [aria-disabled="true"]')).map(function (el) { return (el.getAttribute('data-pg') || el.className) + ':' + (el.getAttribute('title') || ''); }),
      name: title ? title.getAttribute('title') : null,
      nameText: title ? title.textContent : null,
      titleWidth: title ? Math.round(title.getBoundingClientRect().width) : null,
      titleNeed: title ? title.scrollWidth : null,
      gap: (function () { var g = bar.querySelector('.pg-bar-gap'); return g ? Math.round(g.getBoundingClientRect().width) : 0; })()
    };
  })()`
  /* The third shape is the one that squeezed the name hardest: a run waiting
   * on a human gate carries `Release the gate` beside the row and measured the
   * name at 15px of its 145px before the floor below existed. */
  const ROUTES = [
    ['view=canvas&graph=release-gate-review&layout=raw', 'the review route'],
    ['view=canvas&graph=release-gate&layout=raw', 'a run waiting on a human gate'],
    ['view=canvas&graph=monkey-testing', 'a running plan']
  ]
  const SIZES = [[360, 640], [390, 844], [449, 900], [560, 900], [1280, 800]]
  for (const [query, route] of ROUTES) {
    for (const size of SIZES) {
      const label = size[0] + 'x' + size[1]
      await ctx.resize(size[0], size[1])
      /* A fresh open per width, so the measurement starts from a bar with
       * nothing selected instead of inheriting the previous width's selection. */
      await ctx.open(query)
      await ctx.sleep(200)
      const rest = await ctx.evaluate(read)
      assert(rest.count >= 2, `the bar has no buttons to measure on ${route} at ${label}`)
      /* 45px plus the 8 the tap rule below 560 adds to every button. The
       * assertion's job is that the bar is one row, which `lonely` proves. */
      assert(rest.height <= 56, `the bar is ${rest.height}px on ${route} at ${label} with nothing selected`)
      assertEqual(rest.lonely, 0, `a button sits alone on its row on ${route} at ${label}`)
      assertEqual(rest.outside, 0, `a control is off the side of the window on ${route} at ${label}`)
      /* The complaint this whole pass answers was a bar of buttons that could
       * not act: Save and Delete were painted `disabled` with nothing selected
       * and nothing to save. A hard-disabled control cannot say why it is
       * there, and a soft one that says nothing is the same button with a
       * different attribute. Both are held to the rule at every width. */
      assertEqual(rest.disabled, 0, `the canvas paints ${rest.disabled} control(s) disabled on ${route} at ${label}`)
      assert(
        rest.soft.every(function (s) { var at = s.indexOf(':'); return at >= 0 && s.slice(at + 1).trim().length > 0; }),
        `a control the canvas marks unavailable does not say why on ${route} at ${label}: ${rest.soft.join(', ')}`
      )
      assert(rest.name === rest.nameText, `the truncated title lost its full name on ${route} at ${label}: ${rest.name}`)
      /* One row is only half the promise. Measured at 390 before this floor
       * existed, the bar held one row in the state that most needs a name — a
       * run waiting on a human gate — with the name painted 15px of the 145px
       * it holds: one character and an ellipsis, and `title` is not a touch
       * affordance. 360 stays exempt, and now for a measured reason rather than
       * assumed one: with the spacer gone below 560 the review route shows the
       * whole 145px there, but a run waiting on a human gate carries one more
       * action than it has room for and still spends 48px on the name. The
       * cause is pinned below; the outcome is only promised where the bar holds
       * it on every route. */
      if (size[0] <= 560) {
        assertEqual(rest.gap, 0, `the spacer takes ${rest.gap}px on ${route} at ${label}`)
      }
      if (size[0] >= 390) {
        assert(
          rest.titleNeed > 0 && rest.titleWidth >= rest.titleNeed * 0.45,
          `the plan name is ${rest.titleWidth}px of ${rest.titleNeed}px on ${route} at ${label}`
        )
      }
      await ctx.click('.pg-node')
      await ctx.sleep(220)
      const picked = await ctx.evaluate(read)
      /* This used to require that the selection ADDED a control, because the
       * Delete button appeared in the bar. That button moved to the menu (it
       * was moving Add step 60px left as it arrived), so the guard is now the
       * opposite one and the stronger property: a selection changes the plan
       * the bar talks about, not the bar. */
      assertEqual(
        (await ctx.selectedIds()).length,
        1,
        `the click selected nothing on ${route} at ${label}, so nothing was measured`
      )
      assertEqual(picked.count, rest.count, `selecting a step changed the bar's button count on ${route} at ${label}`)
      assertEqual(picked.height, rest.height, `the bar changed height on ${route} at ${label} once a step was selected`)
      assertEqual(picked.lonely, 0, `a button sits alone on its row on ${route} at ${label} once a step is selected`)
      assertEqual(picked.outside, 0, `a control is off the side of the window on ${route} at ${label} once a step is selected`)
    }
  }
})

check('layout', 'the dialog gives a phone its width and a desktop its margin', async (ctx) => {
  /* The overlay dialog was 88px narrower than the window at every size, and 40px
   * of that sat inside a scrim that already had its own padding: measured at 360
   * the dialog was 272px, so the canvas lost 72px and the plan name the bar draws
   * shrank to nothing. The margin is now proportional (clamp) and the width grows
   * with the window instead of stepping at a breakpoint. */
  const read = `(function(){
    var d = document.querySelector('.pgx-dialog');
    if (!d) return null;
    var r = d.getBoundingClientRect();
    var t = document.querySelector('.pg-bar-title');
    return {
      left: Math.round(r.left),
      right: Math.round(window.innerWidth - r.right),
      width: Math.round(r.width),
      name: t ? Math.round(t.getBoundingClientRect().width) : null
    };
  })()`
  const widths = [360, 449, 600, 900, 1280]
  const seen = []
  for (const width of widths) {
    await ctx.resize(width, 800)
    await ctx.open('view=launcher&launcher=overlay&graph=monkey-testing')
    await ctx.sleep(240)
    const box = await ctx.evaluate(read)
    assert(box !== null, `the overlay has no dialog at ${width}px`)
    seen.push(box.width)
    assert(box.name > 0, `the plan name takes no width at ${width}px`)
    /* A phone keeps a hairline of margin; a wide window keeps enough that the
     * dialog reads as a layer rather than a takeover. The middle widths take
     * whatever the clamp gives them, and the point is that nothing steps. */
    if (width <= 449) {
      assert(box.left <= 12, `the dialog leaves ${box.left}px on the left at ${width}px`)
      assert(box.right <= 12, `the dialog leaves ${box.right}px on the right at ${width}px`)
    }
    if (width >= 900) assert(box.left >= 24, `the dialog has only ${box.left}px of margin at ${width}px`)
  }
  /* Wider window, wider dialog: the middle widths used to be narrower than the
   * phone below them because the margin stepped down at the 560px breakpoint. */
  for (let i = 1; i < seen.length; i += 1) {
    assert(seen[i] > seen[i - 1], `the dialog shrank from ${seen[i - 1]}px at ${widths[i - 1]} to ${seen[i]}px at ${widths[i]}`)
  }
})

check('layout', 'the framing row gives its two fields the width of the row', async (ctx) => {
  /* The start and the expected result are the two sentences the whole plan is
   * about, and they shared the row equally with a button that kept all of its
   * label. Measured at 390px before the fix: each field got 107px, the start
   * input 79px - 14% of the 61 characters it holds - and the expected-result
   * input 28px, which is less than one character of the 90 it holds. At 760px
   * it was still 38%, so this was not only a phone problem. Below 960px each
   * field now takes the whole row. */
  await ctx.open('view=canvas&graph=release-gate-review')
  await ctx.openGoal()
  await ctx.sleep(140)
  await ctx.resize(390, 844)
  const phone = await ctx.evaluate(`(function(){
    function room(sel){
      var el = document.querySelector(sel);
      if (!el) return null;
      var cs = getComputedStyle(el);
      var inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      var canvas = document.createElement('canvas').getContext('2d');
      canvas.font = cs.fontSize + ' ' + cs.fontFamily;
      var full = canvas.measureText(el.value).width;
      return { width: Math.round(el.getBoundingClientRect().width),
               chars: el.value.length,
               shows: Math.round(100 * Math.min(1, inner / full)) };
    }
    var frame = document.querySelector('.pg-frame').getBoundingClientRect();
    return { start: room('[data-pg="frame-start"]'),
             expected: room('[data-pg="frame-expected"]'),
             frameH: Math.round(frame.height) };
  })()`)
  assert(phone.start && phone.expected, 'a framing field is missing at 390px')
  assert(phone.start.width > 200, `at 390px the start field is ${phone.start.width}px wide`)
  assert(phone.expected.width > 200, `at 390px the expected-result field is ${phone.expected.width}px wide`)
  assert(phone.start.shows >= 80,
    `at 390px the start field shows ${phone.start.shows}% of the ${phone.start.chars} characters it holds`)
  assert(phone.expected.shows >= 45,
    `at 390px the expected-result field shows ${phone.expected.shows}% of the ${phone.expected.chars} it holds`)
  /* One row each is the point: if the fields stayed side by side the row would
   * still be 39px tall, and the two numbers above would be back to 107px. */
  assert(phone.frameH > 60, `at 390px the framing row is still a single ${phone.frameH}px row`)

  /* The phone was never the only place this happened. Above 960px the two
   * fields split the row 50/50 whatever they held, so the long value lost its
   * tail on an ordinary laptop: measured before the fix, the expected-result
   * field showed 96% of itself at 1280 and 69% at 1024, both of them a cut
   * with no ellipsis and no way to see the end at a glance. Content-sized
   * fields give each sentence the width it needs and let the row wrap rather
   * than clip. Measured after: 100% at 1280, 1152 and 1024. */
  for (const [width, height] of [[1280, 800], [1024, 768]]) {
    await ctx.resize(width, height)
    /* The measure is the px the text runs past its content box, not a
     * percentage of a box read back from clientWidth: on an <input> sized by
     * field-sizing:content, clientWidth reports the content box itself, so a
     * percentage computed from it is short by the padding and said 97% about a
     * field that held all 90 of its characters. Content box from the rect,
     * minus borders and paddings, against the measured text advance. */
    const desk = await ctx.evaluate(`(function(){
      function room(sel){
        var el = document.querySelector(sel);
        if (!el) return null;
        var cs = getComputedStyle(el);
        var b = el.getBoundingClientRect();
        var inner = b.width - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)
                              - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        var canvas = document.createElement('canvas').getContext('2d');
        canvas.font = cs.fontSize + ' ' + cs.fontFamily;
        var full = canvas.measureText(el.value).width;
        return { inner: Math.round(inner), text: Math.round(full),
                 over: Math.round(10 * Math.max(0, full - inner)) / 10 };
      }
      var frame = document.querySelector('.pg-frame').getBoundingClientRect();
      var past = Array.prototype.filter.call(
        document.querySelectorAll('.pg-frame *'),
        function(el){ var b = el.getBoundingClientRect(); return b.width > 0 && b.right > window.innerWidth + 1; }
      ).length;
      return { start: room('[data-pg="frame-start"]'),
               expected: room('[data-pg="frame-expected"]'),
               past: past, frameH: Math.round(frame.height) };
    })()`)
    assert(desk.start && desk.expected, `a framing field is missing at ${width}px`)
    assert(desk.expected.over <= 1,
      `at ${width}px the expected-result field runs ${desk.expected.over}px past its box ` +
      `(${desk.expected.text}px of text in ${desk.expected.inner}px)`)
    assert(desk.start.over <= 1,
      `at ${width}px the start field runs ${desk.start.over}px past its box ` +
      `(${desk.start.text}px of text in ${desk.start.inner}px)`)
    /* Taking the width from the neighbour must not take it from the row: a
     * content-sized field that never shrinks pushes the drafting button off
     * the right edge, which is what the first attempt at this did. The value
     * has to be longer than the window for that to be visible, so the field is
     * filled with 240 characters first — with the two fixtures' own 90-char
     * sentences the field stops at `max-width:100%` and cannot overflow, which
     * made this assertion pass no matter what the CSS said. Proved red by
     * restoring `flex:0 0 auto` on `.pg-frame-field`: field 1717px wide,
     * scrollWidth 1809 against a 1280 window, two elements past the edge. */
    const spill = await ctx.evaluate(`(function(){
      var el = document.querySelector('[data-pg="frame-expected"]');
      var keep = el.value;
      var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, 'X'.repeat(240));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return new Promise(function(resolve){
        requestAnimationFrame(function(){ requestAnimationFrame(function(){
          var past = Array.prototype.filter.call(
            document.querySelectorAll('.pg-frame *'),
            function(x){ var b = x.getBoundingClientRect(); return b.width > 0 && b.right > window.innerWidth + 1; }
          ).map(function(x){ return x.className; });
          var scrollW = document.documentElement.scrollWidth;
          /* Put the sentence back before the next width is measured: a 240-
           * character value is longer than any of these windows, so leaving it
           * in would make the box-overflow assertion above fail at the next
           * width for a reason that has nothing to do with the layout. */
          setter.call(el, keep);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          resolve({ past: past, scrollW: scrollW });
        }); });
      });
    })()`)
    assertEqual(spill.past.length, 0,
      `at ${width}px a ${240}-character value pushes ${spill.past.join(', ')} past the window edge ` +
      `(scrollWidth ${spill.scrollW} against ${width})`)
  }
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

check('turn card', 'the card for a paused run says it paused, and Open reaches the host', async (ctx) => {
  /* The turn card is the one surface that renders inside the conversation
   * rather than in a panel, and it was the only one with no test at all. It
   * also had a real defect: a gated turn borrowed the "advanced" headline, so
   * one card said the plan had advanced and, two lines later, that it was
   * waiting at a human gate. */
  await ctx.open('view=launcher&launcher=card&card=gate')
  assertEqual(await ctx.count('.pgs-card'), 1, 'the turn card did not render')
  const paused = await ctx.evaluate(`(function(){
    var card = document.querySelector('.pgs-card');
    return { head: card.querySelector('.pgs-card__kind').textContent,
             meta: card.querySelector('.pgs-card__meta').textContent };
  })()`)
  assert(/paused/i.test(paused.head), `a paused run's card said "${paused.head}"`)
  assert(/human gate/i.test(paused.meta), `the card does not name the gate it stopped at: "${paused.meta}"`)
  assert(!/advanced/i.test(paused.head), 'the card still claims a gated run advanced')

  /* The card's own button is the only control it draws, and it was wired
   * through a helper with no hook — reachable by eye, unreachable by name. */
  /* No overlay is mounted at this route, so the click's only trace is the
   * store the button writes through the service the plugin provides. That is
   * the honest measure: the button's job is to ask for that graph, not to
   * paint a panel that this page never mounted. */
  await ctx.click('[data-pg="card-open"]')
  const opened = await ctx.evaluate(`(function(){
    var service = window.__DEMO_SERVICE__;
    if (!service || typeof service.openGraph !== 'function') return null;
    return { graphId: service.openGraph(), open: service.isOpen() };
  })()`)
  assert(opened !== null, 'the plugin provided no service the card could open through')
  assertEqual(opened.graphId, 'monkey-testing', 'Open asked for the wrong graph')
  assert(opened.open === true, 'Open never opened the editor')

  /* An advanced turn is the other headline, and it must not read as paused. */
  await ctx.open('view=launcher&launcher=card')
  const advanced = await ctx.text('.pgs-card__kind')
  assert(/advanced/i.test(advanced || ''), `an advanced turn's card said "${advanced}"`)
})

check('turn card', 'a card that reports a refusal names the count, not the braces', async (ctx) => {
  /* The turn card is the fourth surface that paints a refusal, and it was the
   * one that never filled its dictionary line: it looked the key up, found it,
   * and put the template on screen, so a failed read read "The graph was not
   * saved: {count} problems." next to a card that otherwise looked fine. Two
   * things had to be true for that and both are pinned here — the card calls
   * the shared builder, and the refusal reaches it with its `details` bag
   * intact. `readState` used to drop `details`, which left the builder nothing
   * to substitute and made the first alone insufficient. */
  await ctx.open('view=launcher&launcher=card&card=broken')
  /* The strip appears when the cheap state read rejects, which is a round trip
   * after boot, so poll rather than trusting the settle delay. */
  let shown = null
  for (let attempt = 0; attempt < 60; attempt += 1) {
    shown = await ctx.text('.pgs-strip__error')
    if (shown) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert(shown, 'the card never reported the refusal it was handed')
  assert(/2 problem/i.test(shown), `the card said "${shown}" instead of naming the count`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(shown), `a template reached the screen: "${shown}"`)
  assert(!/error\.PLAN_GRAPH_/.test(shown), `a bare key reached the screen: "${shown}"`)

  /* The tooltip carries the host's own sentence. It is a second rendering of
   * the same refusal and used to be the only place the raw message survived —
   * so if the visible line gets a sentence and the tooltip keeps the template,
   * the two disagree about one fact in front of the reader. */
  const tip = await ctx.evaluate(
    `(function(){ var el = document.querySelector('.pgs-strip__error');` +
      ` return el ? el.getAttribute('title') : null; })()`
  )
  assert(/2 problem/i.test(tip || ''), `the tooltip read "${tip}"`)
  assert(!/\{[A-Za-z0-9_]+\}/.test(tip || ''), `a template reached the tooltip: "${tip}"`)
})

check('layout', 'a plan that does not fit says so, and the hint fits it', async (ctx) => {
  /* Below about 1000px a seven-card plan cannot be shown at the 55% floor, and
   * the honest answer is to say so rather than to pretend. Measured on this
   * fixture after the empty pane stopped taking 336px of width: the hint first
   * appears at a 1000px window, and pressing it fits the plan — which is the
   * only thing it promises. The threshold used to be 1280px, and that number
   * was a measurement of the pane, not of the plan: it moved down when the
   * pane stopped being mounted on an empty selection. */
  await ctx.open('view=launcher&launcher=overlay')
  await ctx.resize(1600, 900)
  assertEqual(await ctx.count('[data-pg="clipped"]'), 0, 'the hint is showing while everything fits')

  await ctx.resize(1000, 760)
  assertEqual(await ctx.count('[data-pg="clipped"]'), 1, 'a clipped plan does not say it is clipped')
  const label = await ctx.text('[data-pg="clipped"]')
  assert(label && label.length > 3, 'the hint has no words in it')

  const before = await ctx.transform('.pg-world')
  await ctx.click('[data-pg="clipped"]')
  await ctx.sleep(320)
  const after = await ctx.transform('.pg-world')
  assert(after !== before, 'pressing the hint changed nothing')

  /* The hint is a statement about geometry, so it must be able to become
   * false again — a permanently-visible "part of this is off screen" would be
   * worse than none. */
  const stillShowing = await ctx.evaluate(`(function(){
    var view = document.querySelector('.pg-viewport');
    if (!view) return null;
    var box = view.getBoundingClientRect();
    var cards = document.querySelectorAll('.pg-node');
    var out = 0;
    for (var i = 0; i < cards.length; i += 1) {
      var r = cards[i].getBoundingClientRect();
      if (r.right <= box.left + 1 || r.left >= box.right - 1) out += 1;
    }
    return { out: out, hint: document.querySelectorAll('[data-pg="clipped"]').length };
  })()`)
  assertEqual(
    stillShowing.hint,
    stillShowing.out > 0 ? 1 : 0,
    'the hint disagrees with the geometry it describes'
  )
  await ctx.resize(VIEWPORT.width, VIEWPORT.height)
})

/* ------------------------------------------------------------------ */
/* contrast                                                           */
/* ------------------------------------------------------------------ */

/**
 * The floor every label in this editor has to clear.
 *
 * The CSS once borrowed `--dsw-alias-label-caption` (2.13:1 on white) and
 * `--dsw-alias-label-tertiary` (3.71:1) for its 9-13px labels. Both are host
 * tokens meant for large or decorative text, and both were painting real
 * sentences: every "Done", every revision count, the empty-pane sentence that
 * tells you what to click. Twelve of twenty-six text runs on one screen were
 * under WCAG AA, and nothing noticed, because a colour is not visible in a
 * diff and no test had ever measured one.
 *
 * This check is the reason the fix cannot regress. It measures the live DOM in
 * both palettes, which is the only form of the check that also catches the
 * case where a rule is correct but a token changed underneath it.
 */
const CONTRAST_ROUTES = [
  { query: 'view=canvas&graph=monkey-testing', root: '.pg-root', why: 'the running plan' },
  { query: 'view=canvas&graph=monkey-testing&theme=dark', root: '.pg-root', why: 'the same plan, dark' },
  { query: 'view=node&graph=monkey-testing&node=triage', root: '.pg-root', why: 'the inspector pane' },
  { query: 'view=node&graph=monkey-testing&node=triage&theme=dark', root: '.pg-root', why: 'the pane, dark' },
  { query: 'view=canvas&graph=release-gate', root: '.pg-root', why: 'a gate with a failed branch' },
  { query: 'view=palette&graph=palette&layout=raw', root: '.pg-root', why: 'one of every kind' },
  { query: 'view=launcher&launcher=overlay', root: '.pgx-dialog', why: 'the overlay, whose head sits outside the canvas' },
  { query: 'view=launcher&launcher=view&graph=monkey-testing', root: '.pgx-embed', why: 'the inline tab, likewise' }
]

check('contrast', 'every label clears WCAG AA in both palettes', async (ctx) => {
  const failures = []
  let measured = 0
  let sawLight = false
  let sawDark = false
  const unreadable = []

  for (const route of CONTRAST_ROUTES) {
    await ctx.open(route.query)
    const colours = await ctx.palette()
    if (colours.dark) sawDark = true
    else sawLight = true
    const rows = await ctx.contrast(route.root)
    /* A route that painted nothing would pass silently, which is the exact
     * failure mode this check exists to catch. */
    assert(rows.length > 0, `${route.why}: no text was found to measure`)
    measured += rows.length
    for (const row of rows) {
      /* A colour the helper cannot parse used to be skipped, which is how the
       * `color-mix` surface stayed unmeasured while the guard reported green.
       * Not knowing a ratio is not the same as knowing it is fine. */
      if (row.unreadable) {
        unreadable.push(`${route.why}: ${row.sel} «${row.sample}» resolved to ${row.colour}`)
      } else if (row.ratio < row.floor) {
        failures.push(
          `${route.why}: ${row.sel} «${row.sample}» is ${row.ratio}:1 at ${row.size}px, floor ${row.floor}`
        )
      }
    }
  }

  /* Both palettes must actually have been rendered. The theme is a query
   * parameter on the demo page; if it stopped working, half this check would
   * quietly measure light twice and still pass. */
  assert(sawLight && sawDark, 'the dark palette was never rendered, so half of this check measured nothing')
  assert(measured >= 100, `only ${measured} text runs were measured across ${CONTRAST_ROUTES.length} screens`)
  assertEqual(failures.length, 0, 'text below the contrast floor:\n        ' + failures.join('\n        '))
  assertEqual(
    unreadable.length,
    0,
    'colours this check could not read, so could not clear:\n        ' + unreadable.join('\n        ')
  )
})

/* Every run status the bar can print, including the ones no screen shows.
 *
 * `blocked`, `completed` and `failed` are reaches of a real run, and no demo
 * route has ever put one on screen, so the check above measured the status chip
 * exactly once -- `running`. Measured raw on the day this was written, the chip
 * came out 2.15:1 for `blocked` on white, 2.28:1 for `completed`, and the failed
 * red landed on exactly 4.5:1 light and 4.24:1 on the dark canvas. Those are the
 * three statuses a person most needs to read. The colours are a 60 percent mix
 * toward the primary label now, and this check is what keeps that true: it puts
 * one chip per status where the real one is painted, measures it there, and
 * takes it away again.
 */
const ALL_STATUSES = ['review', 'running', 'blocked', 'completed', 'failed', 'aborted']

check('contrast', 'every run status is readable, including the ones no screen shows', async (ctx) => {
  const failures = []
  let measured = 0
  const surfaces = [
    { query: 'view=canvas&graph=monkey-testing', host: '.pg-bar', cls: 'pg-chip', why: 'the bar, light' },
    { query: 'view=canvas&graph=monkey-testing&theme=dark', host: '.pg-bar', cls: 'pg-chip', why: 'the bar, dark' },
    { query: 'view=launcher&launcher=overlay&graph=monkey-testing', host: '.pgx-head', cls: 'pgx-chip', why: 'the overlay head, light' },
    { query: 'view=launcher&launcher=overlay&graph=monkey-testing&theme=dark', host: '.pgx-head', cls: 'pgx-chip', why: 'the overlay head, dark' }
  ]

  for (const surface of surfaces) {
    await ctx.open(surface.query)
    /* The overlay head used to state the run status itself, and the bar 83px
     * below stated the same one: two chips reading `Running` in two bands. A
     * heading that repeats what the body says is decoration. This counts the
     * two places that can state it, because a screen should state it once --
     * an assertion on the head alone would also pass if the chip were still
     * rendered and simply stopped being handed a status. */
    if (surface.cls === 'pgx-chip') {
      const inHead = await ctx.count('.pgx-head .pgx-chip')
      const inBar = await ctx.count('.pg-bar .pg-chip')
      assertEqual(inHead, 0, surface.why + ': the heading states the run status too')
      assertEqual(
        inHead + inBar,
        1,
        `${surface.why}: the run status is stated ${inHead + inBar} times across the head and the bar, and a screen should state it once`
      )
    }

    const before = await ctx.count(surface.host + ' > *')
    const placed = await ctx.evaluate(`(function(){
      var host = document.querySelector(${JSON.stringify(surface.host)});
      if (!host) return 0;
      var list = ${JSON.stringify(ALL_STATUSES)};
      for (var i = 0; i < list.length; i += 1) {
        var el = document.createElement('span');
        el.className = ${JSON.stringify(surface.cls)} + ' ' + ${JSON.stringify(surface.cls)} + '--' + list[i];
        el.setAttribute('data-probe', 'status');
        el.textContent = list[i];
        host.appendChild(el);
      }
      return list.length;
    })()`)
    assertEqual(placed, ALL_STATUSES.length, surface.why + ': the probe chips could not be placed')

    const rows = await ctx.contrast(surface.host)
    const chips = rows.filter((row) => row.sel.indexOf(surface.cls + '--') >= 0)
    assertEqual(
      chips.length,
      ALL_STATUSES.length,
      `${surface.why}: ${chips.length} of ${ALL_STATUSES.length} status chips were measured, so the rest are unproven`
    )
    measured += chips.length
    for (const row of chips) {
      if (row.unreadable) {
        failures.push(`${surface.why}: ${row.sel} resolved to ${row.colour}`)
      } else if (row.ratio < row.floor) {
        failures.push(`${surface.why}: ${row.sel} is ${row.ratio}:1 at ${row.size}px, floor ${row.floor}`)
      }
    }

    await ctx.evaluate(`(function(){
      var made = document.querySelectorAll('[data-probe="status"]');
      for (var i = 0; i < made.length; i += 1) made[i].remove();
      return made.length;
    })()`)
    assertEqual(await ctx.count(surface.host + ' > *'), before, surface.why + ': the probe chips were left behind')
  }

  assert(measured >= 24, `only ${measured} status chips were measured across ${surfaces.length} surfaces`)
  assertEqual(failures.length, 0, 'a run status below the contrast floor:\n        ' + failures.join('\n        '))
})

/* The screens a person can press a control on. The turn card is deliberately
 * absent: it renders inside the host's transcript, not in this shell, and the
 * buttons it draws are the host's, not this editor's. */
const TARGET_ROUTES = [
  { query: 'view=canvas&graph=monkey-testing&layout=raw', root: '.pg-root', why: 'the running plan' },
  { query: 'view=canvas&graph=release-gate-review&layout=raw', root: '.pg-root', why: 'a plan in review, where the band adds two answers' },
  { query: 'view=node&graph=monkey-testing&node=triage', root: '.pg-root', why: 'the inspector pane' },
  { query: 'view=palette&graph=palette&layout=raw', root: '.pg-root', why: 'one of every kind' },
  { query: 'view=launcher&launcher=overlay&graph=monkey-testing', root: '.pgx-dialog', why: 'the overlay, whose legend sits nearest an edge' },
  /* The card inside the conversation was the one surface this sweep never
   * opened, and that is the whole reason its Open button sat at 47x22 while
   * every other control in the product cleared 24: the floor was a rule the
   * sweep enforced, not a habit the stylesheet kept. */
  { query: 'view=launcher&launcher=card&card=gate', root: '.pgs-card', why: 'the card inside the conversation, which until now was never measured' },
  /* The two surfaces the editor never opens. The index is where a plan is
   * deleted, and its Delete is a 24px glyph inside a 37px row; the pill is the
   * only way in from the composer. Neither was in the sweep, so both were
   * governed by nothing but habit. */
  { query: 'view=launcher&launcher=pick', root: '.pgx-dialog', why: 'the plan index, where Delete sits inside a row' },
  { query: 'view=launcher&launcher=pill&graph=monkey-testing', root: '.pgl-wrap', why: 'the composer pill, the way in from the conversation' }
]

check('limits', 'the eighty-step ceiling says so instead of swallowing the press', async (ctx) => {
  /* The canvas refuses a graph past 80 steps, the same way the server refuses
   * it with `too_many_nodes`. Until this check existed the refusal was a bare
   * `return`: measured at the ceiling, the seventy-fifth press of Add node
   * added nothing, painted nothing, and left the button enabled — which reads
   * as an editor that has stopped working, not as a rule. The press now
   * answers with the limit, and the button states it before it is pressed. */
  await ctx.open('view=canvas&graph=release-gate&layout=raw')

  const ceiling = 80
  for (let i = 0; i < ceiling + 5; i += 1) {
    const nodes = await ctx.count('.pg-node')
    if (nodes >= ceiling) break
    await ctx.click('[data-pg="add-node"]')
  }
  await ctx.sleep(240)

  assertEqual(await ctx.count('.pg-node'), ceiling, 'the canvas did not stop at the ceiling')

  /* The control says why before it is pressed, and keeps its place in the
   * tab ring so it can be asked. */
  assertEqual(
    await ctx.attribute('[data-pg="add-node"]', 'aria-disabled'),
    'true',
    'Add node looks usable at the ceiling'
  )
  const title = await ctx.attribute('[data-pg="add-node"]', 'title')
  assert(/80/.test(title || ''), 'the ceiling is not stated on the button: ' + title)

  /* Pressing it once more answers with the limit rather than doing nothing. */
  const banner = await ctx.count('.pg-banner')
  await ctx.click('[data-pg="add-node"]')
  await ctx.sleep(240)
  assertEqual(await ctx.count('.pg-node'), ceiling, 'a press at the ceiling added a step anyway')
  const text = await ctx.text('.pg-banner')
  assertEqual(await ctx.count('.pg-banner'), 1, 'a press at the ceiling said nothing')
  assert(/80 steps/.test(text), 'the banner does not name the limit: ' + text)
  assert(!/\{[A-Za-z0-9_]+\}/.test(text), 'the banner printed a placeholder: ' + text)
  assert(banner === 0 || banner === 1, 'the banner count is impossible')
})

check('targets', 'every control is at least 24px, or far enough from its neighbour', async (ctx) => {
  const small = []
  const close = []
  let measured = 0

  for (const route of TARGET_ROUTES) {
    await ctx.open(route.query)
    const rows = await ctx.targets(route.root)
    /* A route that painted no control would pass this quietly, which is the one
     * failure mode the check exists to catch. */
    assert(rows.total > 0, `${route.why}: no control was found to measure`)
    measured += rows.total
    for (const hit of rows.undersized) small.push(`${route.why}: ${hit}`)
    for (const hit of rows.tooClose) close.push(`${route.why}: ${hit}`)
  }

  assert(measured >= 30, `only ${measured} controls were measured across ${TARGET_ROUTES.length} screens`)
  /* Plain assert, not assertEqual: the list is the whole message, and appending
   * ": expected 0, got 10" after ten named controls reads as if the count were
   * the finding. */
  assert(small.length === 0, 'controls under 24 by 24:\n        ' + small.join('\n        '))
  assert(close.length === 0, 'a small control within 24px of a neighbour:\n        ' + close.join('\n        '))
})

/* ------------------------------------------------------------------ */
/* driver                                                             */
/* ------------------------------------------------------------------ */

function selectedByOnly(entry, filters) {
  if (!filters.length) return true
  for (const filter of filters) {
    if (entry.group === filter) return true
    if (entry.name.toLowerCase().includes(filter.toLowerCase())) return true
  }
  return false
}

async function main() {
  const argv = process.argv.slice(2)
  const only = argv
    .filter((entry) => entry.startsWith('--only='))
    .flatMap((entry) => entry.slice('--only='.length).split(','))
    .filter(Boolean)
  const keep = argv.includes('--keep')

  const selected = CHECKS.filter((entry) => selectedByOnly(entry, only))
  if (!selected.length) {
    console.error(red('no checks matched ') + (only.join(', ') || '(nothing)'))
    process.exitCode = 1
    return
  }

  console.log(bold(`plan-graph click-through: ${selected.length} checks`))
  if (only.length) console.log(dim(`  filtered by ${only.join(', ')}`))

  copySources()
  const server = await startServer()
  const chrome = await launchChrome()
  let cdp = null
  const results = []

  try {
    cdp = await openPage(chrome.port)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false
    })
    /* A headless page never reports itself as focused, so `:focus-visible`
       never matches even while `document.activeElement` is set — which made a
       ring that a person sees every day measure as missing, and a ring that
       was genuinely absent measure the same. Emulation is the only way to ask
       what is PAINTED rather than what is merely focused. */
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })

    /* A chunk that never loads reports as "no chunk registered as X" from
     * inside the plugin, which names the symptom and not the request. Turning
     * Network on lets the runner say which URL failed, which is the difference
     * between a mystery and a diagnosis. Seen once: `client.inspector.js` was
     * never registered on one route and every later check still passed. */
    await cdp.send('Network.enable')

    const ctx = makeContext(cdp)
    const errors = []
    const requests = []
    cdp.on((message) => {
      if (message.method === 'Network.requestWillBeSent' ||
        message.method === 'Network.loadingFailed' ||
        message.method === 'Network.responseReceived') {
        requests.push(message)
        return
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const detail = message.params.exceptionDetails
        errors.push(
          'exception: ' +
            (detail.exception && detail.exception.description ? detail.exception.description : detail.text)
        )
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        errors.push('console.error: ' + message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '))
      }
    })

    let current = null
    for (const entry of selected) {
      current = entry
      errors.length = 0
      requests.length = 0
      const started = Date.now()
      try {
        await entry.run(ctx)
        const noise = errors
          .concat(requestProblems(requests))
          .filter((line) => !/Download the React DevTools/.test(line))
        if (noise.length) throw new Error(noise[0])
        results.push({ entry, ok: true, ms: Date.now() - started })
        /* The widest group is "turn card" at 9 characters, which leaves no
         * gap at all — the line read "PASS turn cardthe card for a paused
         * run". Pad past the widest name and separate the two halves. */
        console.log(green('PASS ') + dim(entry.group.padEnd(10) + '· ') + entry.name)
      } catch (error) {
        results.push({ entry, ok: false, message: error.message, ms: Date.now() - started })
        console.log(red('FAIL ') + dim(entry.group.padEnd(10) + '· ') + entry.name)
        /* The whole message, indented, not its first line. A check that
         * names the twelve controls it found undersized is worth nothing if
         * only the header reaches the console: the reader is left holding a
         * verdict with no subject in it. */
        for (const line of String(error.message).split('\n')) {
          console.log('       ' + red(line))
        }
      }
    }

    /* A page that died mid-run would otherwise leave every later check
     * "passing" against a blank document. The probe has to be about the PAGE,
     * not about plugin markup: the last check deliberately closes the overlay,
     * so ".pg-root is gone" is the expected end and said nothing about health.
     * The harness mount point and the boot error are the two facts that only a
     * live page keeps. */
    const alive = await ctx.evaluate(
      'Boolean(document.getElementById("stage")) && !window.__DEMO_ERROR__'
    )
    if (!alive && results.length) {
      console.log(red('the page stopped rendering before the run finished'))
      process.exitCode = 1
    }
  } finally {
    if (cdp) cdp.close()
    chrome.child.kill()
    server.close()
    if (!keep) {
      try {
        rmSync(chrome.userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 })
      } catch {
        /* Windows keeps a handle for a moment after the process dies. */
      }
    }
  }

  const failed = results.filter((entry) => !entry.ok)
  const passed = results.length - failed.length

  mkdirSync(SHOTS, { recursive: true })
  const report = [
    `plan-graph click-through — ${results.length} checks`,
    '',
    ...results.map((entry) =>
      /* `results` holds {entry, ok, ms}, not the check itself, so both halves
       * of the label come off `entry.entry`. The name did and the group did
       * not, which is how this file shipped a report where every canvas line
       * read "undefined · Add node puts one step on the canvas" — the group
       * was the only part that was wrong, so nothing looked broken enough to
       * check. A label that reads `undefined` is a report that cannot be
       * trusted to name what failed. */
      /* The elapsed milliseconds are not in the committed report. They are the
       * only part of it that changes on every run, so keeping them meant the
       * file was modified by every green run and a real diff drowned in
       * timing noise. A failing line still carries its message. */
      entry.ok
        ? `PASS  ${entry.entry.group} · ${entry.entry.name}`
        : `FAIL  ${entry.entry.group} · ${entry.entry.name}\n        ${entry.message}`
    ),
    '',
    failed.length
      ? `${failed.length} failed, ${passed} passed`
      : `${passed}/${results.length} passed`
  ].join('\n')
  writeFileSync(join(SHOTS, 'clickthrough.txt'), report + '\n', 'utf8')

  console.log('')
  if (failed.length) {
    console.log(red(`${failed.length} failed`) + `, ${passed} passed`)
    for (const entry of failed) console.log(red('  ' + entry.entry.name))
    process.exitCode = 1
  } else {
    console.log(green(`${passed}/${results.length} passed`) + dim(' — every control was operated'))
  }
  if (results.length === 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(red('click-through crashed: ') + (error && error.stack ? error.stack : error))
  process.exitCode = 1
})
