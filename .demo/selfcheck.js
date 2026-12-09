/**
 * The demo's self-check: does what the browser actually painted still hold the
 * three properties the defects broke?
 *
 * It is deliberately written as assertions about the PLUGIN'S OWN DOM, using
 * the browser's own hit-testing, not as a comparison against a picture. Two
 * consequences that matter:
 *
 *   - `elementFromPoint` is the truth about clipping. `clip-path` does not
 *     change `scrollWidth`/`clientWidth` — the box is still 216x104 and the
 *     text still measures fine — it changes what the compositor DRAWS and
 *     what the hit-tester RETURNS. So the clipping assertions hit-test points
 *     on the glyphs and on the port circles.
 *
 *   - Truncation is not the same as clipping. A `-webkit-line-clamp` box keeps
 *     its ink inside the box by not laying the extra lines out at all, so
 *     `scrollHeight` proves nothing. The check measures a detached, unclamped
 *     clone at the same width and compares the height the text NEEDS with the
 *     height the box GIVES it.
 *
 * The values below (`ZOOM_FLOOR`, `PAD`) are the CONTRACT from the defect
 * report, mirrored here on purpose: a check that imported them from the
 * implementation could not notice the implementation changing its mind.
 */
(function () {
  'use strict'

  var NODE_STATES = ['pending', 'current', 'done', 'failed', 'skipped']
  var EDGE_STATES = ['taken', 'failed', 'candidate', 'untaken']

  /* defect 3's contract: the fit may shrink a plan, never below legibility,
   * and never so far that the first column leaves the panel. */
  var ZOOM_FLOOR = 0.55
  var PAD = 56
  var EPS = 1.0

  function box(el) {
    return el.getBoundingClientRect()
  }

  function overlapArea(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return w > 0 && h > 0 ? w * h : 0
  }

  function stateOf(el, prefix, allowed) {
    var list = el.classList
    for (var i = 0; i < list.length; i += 1) {
      var name = list[i]
      if (name.indexOf(prefix) !== 0) continue
      var value = name.slice(prefix.length)
      if (allowed.indexOf(value) >= 0) return value
    }
    return null
  }

  function round(value, digits) {
    var factor = Math.pow(10, digits === undefined ? 2 : digits)
    return Math.round(value * factor) / factor
  }

  /* ---------------------------------------------------------------- */
  /* truncation: what the text needs vs what the box gives it          */
  /* ---------------------------------------------------------------- */

  function truncation(el) {
    if (el.scrollWidth > el.clientWidth + EPS) {
      return { kind: 'horizontal', needed: el.scrollWidth, given: el.clientWidth }
    }
    var clone = el.cloneNode(true)
    clone.style.position = 'absolute'
    clone.style.visibility = 'hidden'
    clone.style.pointerEvents = 'none'
    clone.style.left = '-10000px'
    clone.style.top = '0'
    clone.style.width = el.clientWidth + 'px'
    /* `setProperty(..., 'important')` and not `clone.style.maxHeight = ...`:
     * a stylesheet rule carrying `!important` beats an inline declaration, so
     * a plain inline reset leaves the clone clamped and the measurement
     * cheerfully agrees with the bug. This is the one place in the check where
     * losing the cascade would make it blind, so it is spelled out. */
    var reset = {
      height: 'auto',
      maxHeight: 'none',
      minHeight: '0',
      overflow: 'visible',
      display: 'block',
      webkitLineClamp: 'unset',
      webkitBoxOrient: 'unset',
      webkitBoxPack: 'unset'
    }
    Object.keys(reset).forEach(function (name) {
      clone.style.setProperty(name, reset[name], 'important')
    })
    document.body.appendChild(clone)
    var needed = clone.scrollHeight
    document.body.removeChild(clone)
    if (needed > el.clientHeight + EPS) {
      return { kind: 'vertical', needed: needed, given: el.clientHeight }
    }
    return null
  }

  /* ---------------------------------------------------------------- */
  /* ink: the rectangles the glyphs really occupy                      */
  /* ---------------------------------------------------------------- */

  function inkRects(el) {
    var range = document.createRange()
    range.selectNodeContents(el)
    var rects = range.getClientRects()
    var out = []
    for (var i = 0; i < rects.length; i += 1) {
      var r = rects[i]
      if (r.width > 0.5 && r.height > 0.5) out.push(r)
    }
    return out
  }

  /* ---------------------------------------------------------------- */
  /* the check                                                         */
  /* ---------------------------------------------------------------- */

  function run(context) {
    var view = context.view
    var fixture = context.fixture
    var expect = fixture.expect || {}
    var checks = []
    var root = document.querySelector('.pg-root')
    var viewport = document.querySelector('.pg-viewport')
    var world = document.querySelector('.pg-world')

    function add(id, ok, detail) {
      checks.push({ id: id, status: ok ? 'pass' : 'fail', detail: detail })
      return ok
    }

    function skip(id, detail) {
      checks.push({ id: id, status: 'skip', detail: detail })
    }

    /* -- 0. the page booted at all ---------------------------------- */
    /* A thrown error before React mounts leaves a page with one line of
     * text and no .pg-root. That is what the temporal-dead-zone bug looked
     * like, and it must fail here rather than produce a tidy blank PNG. */
    if (!add('boot.ready', window.__DEMO_READY__ === true,
      window.__DEMO_ERROR__ ? '__DEMO_ERROR__ ' + window.__DEMO_ERROR__
        : '__DEMO_READY__ ' + String(window.__DEMO_READY__))) {
      return finish(checks, { view: view, fixture: fixture.id })
    }
    if (!add('boot.root', !!root, root ? 'the plugin rendered .pg-root' : 'no .pg-root in the document')) {
      return finish(checks, { view: view, fixture: fixture.id })
    }
    if (!add('boot.viewport', !!viewport && !!world,
      viewport ? 'viewport ' + round(box(viewport).width) + 'x' + round(box(viewport).height)
        : 'no .pg-viewport')) {
      return finish(checks, { view: view, fixture: fixture.id })
    }

    var cards = Array.prototype.slice.call(document.querySelectorAll('.pg-world > .pg-node'))
    var edges = Array.prototype.slice.call(document.querySelectorAll('svg .pg-edge'))
    var expectedNodes = expect.nodes || {}
    var expectedCount = Object.keys(expectedNodes).length

    add('graph.cardCount', cards.length === expectedCount,
      cards.length + ' cards painted, fixture has ' + expectedCount + ' nodes')

    /* -- 1. every node is painted in the state the run says ---------- */
    /* The three-layer contract: path steps win, then the explicit map, then
     * the cursor. A renderer that reads only one of the three paints the
     * wrong state on at least one node of both fixtures, because both
     * fixtures are split across all three layers on purpose. */
    var painted = {}
    var wanted = []
    cards.forEach(function (card) {
      var id = card.getAttribute('data-node-id')
      var state = stateOf(card, 'pg-node--', NODE_STATES)
      painted[id] = state
      if (Object.prototype.hasOwnProperty.call(expectedNodes, id) && state !== expectedNodes[id]) {
        wanted.push(id + ' is ' + state + ', run says ' + expectedNodes[id])
      }
    })
    add('state.nodes', wanted.length === 0,
      wanted.length ? wanted.join('; ') : JSON.stringify(painted))

    var counts = { taken: 0, failed: 0, candidate: 0, untaken: 0 }
    var unknownEdges = []
    edges.forEach(function (edge) {
      if (edge.classList.contains('pg-edge--draft')) return
      var state = stateOf(edge, 'pg-edge--', EDGE_STATES)
      if (!state) unknownEdges.push(edge.getAttribute('class'))
      else counts[state] += 1
    })
    var expectedEdges = expect.edges || {}
    var edgeProblems = []
    if (unknownEdges.length) edgeProblems.push('unclassed edges: ' + unknownEdges.join(', '))
    Object.keys(expectedEdges).forEach(function (state) {
      if (counts[state] !== expectedEdges[state]) {
        edgeProblems.push(state + ' ' + counts[state] + ' != ' + expectedEdges[state])
      }
    })
    add('state.edges', edgeProblems.length === 0,
      edgeProblems.length ? edgeProblems.join('; ') : JSON.stringify(counts))

    /* -- 2. defect 1: nothing is cut --------------------------------- */
    /* 2a. no text is truncated. Titles and branch chips are the two that were
     * cut; the id and the state line are measured too so a narrower card
     * cannot hide behind a rule that only looks at titles. */
    var truncated = []
    cards.forEach(function (card) {
      var id = card.getAttribute('data-node-id')
      Array.prototype.slice
        .call(card.querySelectorAll('.pg-node-title, .pg-branch, .pg-node-id, .pg-node-kind'))
        .forEach(function (el) {
          var cut = truncation(el)
          if (cut) {
            truncated.push(
              id + ' ' + el.className.split(' ')[0] + ' needs ' + round(cut.needed) +
              ' gives ' + round(cut.given) + ' (' + cut.kind + ')'
            )
          }
        })
    })
    add('clip.truncation', truncated.length === 0,
      truncated.length ? truncated.join('; ') :
        cards.length + ' cards, titles and branch chips fit their boxes')

    /* 2a-bis. and nothing sticks out of the card.
     * `clip.truncation` catches text crushed INSIDE its box; this catches the
     * opposite, which is what the fixed 104px card did once its children
     * stopped being allowed to shrink: the second title line was drawn past
     * the card's bottom border, on top of the branch chips. Both are needed —
     * one box cannot be both too small and too large, so a card that satisfies
     * this pair has been sized to its content rather than guessed at. */
    var spilling = []
    cards.forEach(function (card) {
      var id = card.getAttribute('data-node-id')
      var bottom = box(card).bottom
      Array.prototype.slice.call(card.children).forEach(function (child) {
        if (child.classList.contains('pg-port')) return
        var over = box(child).bottom - bottom
        if (over > 0.5) spilling.push(id + ' ' + child.className.split(' ')[0] + ' runs ' + round(over) + 'px past the card')
      })
    })
    add('clip.overflow', spilling.length === 0,
      spilling.length ? spilling.join('; ') : 'every card holds what it paints')

    /* 2b. the glyphs are still where the browser says they are.
     * Every corner of every text rectangle is hit-tested. If the card itself
     * is clipped (the returned clip-path), corners near the slanted edge
     * resolve to something that is not this card, and the check turns red —
     * which is exactly what the negative control does. */
    var inkMisses = []
    var offViewport = []
    var viewportBox = box(viewport)
    cards.forEach(function (card) {
      var id = card.getAttribute('data-node-id')
      Array.prototype.slice
        .call(card.querySelectorAll('.pg-node-title, .pg-branch, .pg-node-id, .pg-node-foot'))
        .forEach(function (el) {
          inkRects(el).forEach(function (r) {
            var points = [
              [r.left + 1.5, r.top + 1.5],
              [r.right - 1.5, r.top + 1.5],
              [r.left + 1.5, r.bottom - 1.5],
              [r.right - 1.5, r.bottom - 1.5]
            ]
            points.forEach(function (point) {
              var x = point[0]
              var y = point[1]
              if (x < viewportBox.left || x > viewportBox.right ||
                  y < viewportBox.top || y > viewportBox.bottom) {
                offViewport.push(id)
                return
              }
              var hit = document.elementFromPoint(x, y)
              if (!hit || !(hit === card || card.contains(hit))) {
                inkMisses.push(id + ' ink at ' + round(x) + ',' + round(y) +
                  ' hit ' + (hit ? hit.className || hit.tagName : 'null'))
              }
            })
          })
        })
    })
    add('clip.ink', inkMisses.length === 0,
      inkMisses.length ? inkMisses.slice(0, 6).join('; ') :
        'every text rectangle hit-tests onto its own card')

    /* 2c. the ports. `.pg-port--out` is the drag handle: it must be the
     * topmost element at its centre AND at four points around the centre,
     * because the old clip-path left only a sliver of it inside the polygon.
     * `.pg-port--in` is decorative (`pointer-events:none` by design), so it is
     * checked geometrically: present, non-degenerate, inside the viewport and
     * not covered by a different card. */
    var portProblems = []
    cards.forEach(function (card) {
      var id = card.getAttribute('data-node-id')
      var out = card.querySelector('.pg-port--out')
      var into = card.querySelector('.pg-port--in')
      if (!out) {
        portProblems.push(id + ' has no out-port')
      } else {
        var r = box(out)
        if (r.width < 1 || r.height < 1) {
          portProblems.push(id + ' out-port has no box')
        } else {
          var cx = r.left + r.width / 2
          var cy = r.top + r.height / 2
          var reach = Math.max(1, Math.min(4, r.width / 3))
          var samples = [[cx, cy], [cx + reach, cy], [cx - reach, cy], [cx, cy + reach], [cx, cy - reach]]
          var bad = 0
          samples.forEach(function (point) {
            if (point[0] < viewportBox.left || point[0] > viewportBox.right ||
                point[1] < viewportBox.top || point[1] > viewportBox.bottom) return
            var hit = document.elementFromPoint(point[0], point[1])
            if (!hit || !(hit === out || out.contains(hit) || hit === card || card.contains(hit))) bad += 1
            else if (hit === card) bad += 1
          })
          if (bad) portProblems.push(id + ' out-port is not grabbable (' + bad + '/5 points clipped)')
        }
      }
      if (!into) {
        portProblems.push(id + ' has no in-port')
      } else {
        var ri = box(into)
        if (ri.width < 1 || ri.height < 1) portProblems.push(id + ' in-port has no box')
        if (ri.left < viewportBox.left - 0.5 || ri.right > viewportBox.right + 0.5 ||
            ri.top < viewportBox.top - 0.5 || ri.bottom > viewportBox.bottom + 0.5) {
          portProblems.push(id + ' in-port is outside the viewport')
        }
        cards.forEach(function (other) {
          if (other === card) return
          var ro = box(other)
          if (ri.left >= ro.left && ri.right <= ro.right && ri.top >= ro.top && ri.bottom <= ro.bottom) {
            portProblems.push(id + ' in-port is covered by ' + other.getAttribute('data-node-id'))
          }
        })
      }
    })
    add('clip.ports', portProblems.length === 0,
      portProblems.length ? portProblems.slice(0, 6).join('; ') :
        cards.length + ' in-ports and ' + cards.length + ' out-ports clear')

    /* 2d. the edge labels are painted after every visible edge path, and after
     * the cards. The labels used to live in the wire <svg>, and that layer
     * paints BEFORE `.pg-world`, so any plate whose midpoint landed under a
     * card was covered by it: measured on the release gate, "ship without a
     * smoke" - the predicate that sends the run back - sat 100% under the gate
     * card. It was drawn and unreadable.
     *
     * The fix is a second <svg> (`.pg-edge-labels`) that comes after the cards.
     * The wires stay below them on purpose: a wire lifted over a card would
     * strike a line through the title it connects.
     *
     * This is asserted structurally rather than by sampling pixels, and the
     * difference matters. The plates are 18px tall and the lines are 1.5-2px,
     * so four corner samples almost never land on a crossing: a pixel check
     * passed even with the defect deliberately restored, which makes it worse
     * than no check at all. The property that actually holds is about DOM
     * order, and that is directly observable.
     *
     * `.pg-edge-hit` is deliberately NOT part of this: it is a 14px transparent
     * stroke that exists only to be clicked, and it paints nothing. */
    var labelProblems = []
    var labelled = 0
    var svg = viewport.querySelector('svg.pg-edges')
    var labelLayer = viewport.querySelector('svg.pg-edge-labels')
    /* NB: named `cardLayer`, not `world`. `var` is function-scoped, so a
     * second `var world` here silently reassigns the `.pg-world` element the
     * fit assertions measure below - and because the noscale injection touches
     * `.pg-world`'s transform, fit.scale then reads a DIFFERENT element, stays
     * green, and the --self-test reports the injection as having no effect.
     * One name, one meaning. */
    var cardLayer = viewport.querySelector('.pg-world')
    var plates = viewport.querySelectorAll('.pg-edge-label-bg').length

    if (!svg) {
      labelProblems.push('the wire layer is missing')
    } else if (!labelLayer) {
      labelProblems.push('the label layer is missing, so labels paint under the cards again')
    } else if (!cardLayer) {
      labelProblems.push('the card layer is missing')
    } else if (plates === 0) {
      labelProblems.push('no edge label plate was painted at all')
    } else {
      /* The three facts that make the fix work, in the order they matter. */
      if (!(svg.compareDocumentPosition(cardLayer) & 4)) {
        labelProblems.push('the wires no longer paint before the cards')
      }
      if (!(cardLayer.compareDocumentPosition(labelLayer) & 4)) {
        labelProblems.push('the labels no longer paint after the cards')
      }
      /* Within the label layer every plate must be a direct child group, so a
       * later line cannot be struck through a plate inside the same layer. */
      var labelWorld = labelLayer.querySelector('g')
      var kids = labelWorld ? Array.prototype.slice.call(labelWorld.children) : []
      kids.forEach(function (child) {
        var isLabel = child.querySelector && child.querySelector('.pg-edge-label-bg')
        if (isLabel) labelled += 1
      })
      if (labelled !== plates) {
        labelProblems.push(labelled + ' label group(s) hold ' + plates + ' plate(s)')
      }
    }
    add('clip.labels', labelProblems.length === 0,
      labelProblems.length ? labelProblems.join('; ') :
        labelled + ' label group(s) painted above every card, wires below them')

    /* -- 3. defect 3: the initial view is a fit ---------------------- */
    var transform = window.getComputedStyle(world).transform
    var matrix = new DOMMatrix(transform === 'none' ? '' : transform)
    var k = matrix.a

    var rects = cards.map(function (card) {
      return { id: card.getAttribute('data-node-id'), r: box(card) }
    })
    var minLeft = Infinity
    var minTop = Infinity
    var maxRight = -Infinity
    var maxBottom = -Infinity
    rects.forEach(function (entry) {
      minLeft = Math.min(minLeft, entry.r.left)
      minTop = Math.min(minTop, entry.r.top)
      maxRight = Math.max(maxRight, entry.r.right)
      maxBottom = Math.max(maxBottom, entry.r.bottom)
    })

    add('fit.scale', k >= ZOOM_FLOOR - 1e-3,
      'k=' + round(k, 3) + ', floor=' + ZOOM_FLOOR)

    add('fit.origin',
      minLeft >= viewportBox.left - EPS && minTop >= viewportBox.top - EPS,
      'first card starts at ' + round(minLeft - viewportBox.left) + ',' +
        round(minTop - viewportBox.top) + ' from the panel corner')

    /* Centred when it fits, anchored at the padding when it does not: a
     * too-wide graph centred puts its first column off the panel, which is
     * how the leftmost node and its in-port disappeared.
     *
     * The overflowing branch demands the padding EXACTLY, not merely "no
     * further left than the padding". `leftGap <= PAD` reads as an upper
     * bound and quietly accepts a graph crammed to -260px — my first version
     * made that mistake, and the squash injection caught it. Both failure
     * directions matter: too far left (off the edge) and too far right (a
     * centred too-wide graph). */
    var bboxW = maxRight - minLeft
    var bboxH = maxBottom - minTop
    var fitsX = bboxW <= viewportBox.width - 2 * PAD + EPS
    var leftGap = minLeft - viewportBox.left
    var rightGap = viewportBox.right - maxRight
    var anchorOk = fitsX
      ? Math.abs(leftGap - rightGap) <= 2.5
      : Math.abs(leftGap - PAD) <= 2.5
    add('fit.anchor', anchorOk,
      'bbox ' + round(bboxW) + 'x' + round(bboxH) + ' in ' + round(viewportBox.width) + 'x' +
        round(viewportBox.height) + ', gaps L' + round(leftGap) + ' R' + round(rightGap) +
        (fitsX ? ' (fits, must be centred)' : ' (overflows, must anchor at ' + PAD + ')'))

    var stranded = rects.filter(function (entry) {
      return overlapArea(entry.r, viewportBox) <= 0
    }).map(function (entry) {
      return entry.id
    })
    add('fit.visible', stranded.length === 0,
      stranded.length ? 'off screen: ' + stranded.join(', ') : 'all ' + rects.length + ' cards are on screen')

    /* The legend is an overlay in the home corner. The whole point of the
     * inset is that no card is parked under it. */
    var legend = document.querySelector('.pg-legend')
    var underLegend = []
    if (legend) {
      var legendBox = box(legend)
      rects.forEach(function (entry) {
        if (overlapArea(entry.r, legendBox) > 0.5) underLegend.push(entry.id)
      })
    }
    add('fit.legend', underLegend.length === 0,
      legend ? (underLegend.length ? 'under the legend: ' + underLegend.join(', ') : 'nothing is parked under the legend')
        : 'legend is hidden, nothing to reserve')

    /* -- 4. defect 2's other half: the layout does not stack cards --- */
    var collisions = []
    for (var i = 0; i < rects.length; i += 1) {
      for (var j = i + 1; j < rects.length; j += 1) {
        var area = overlapArea(rects[i].r, rects[j].r)
        if (area > 0.5) collisions.push(rects[i].id + '/' + rects[j].id + ' ' + round(area) + 'px2')
      }
    }
    add('layout.overlap', collisions.length === 0,
      collisions.length ? collisions.join('; ') : 'no two cards overlap')

    /* -- 5. kind-specific rules the fixtures assert ------------------ */
    if (expect.row) {
      var kinds = cards.map(function (card) {
        var cls = String(card.className)
        var match = cls.match(/pg-node--kind-(\w+)/)
        return match ? match[1] : '?'
      })
      var wantedKinds = expect.kinds || ['task', 'check', 'decide', 'delegate', 'human']
      var missing = wantedKinds.filter(function (kind) {
        return kinds.indexOf(kind) < 0
      })
      add('palette.kinds', missing.length === 0,
        missing.length ? 'missing kinds: ' + missing.join(', ') : kinds.join(', '))

      /* Kinds have to be DISTINGUISHABLE, not merely present. The product
       * dropped the diamond and the parallelogram in favour of a labelled
       * chip, so a check that demanded a polygon would freeze a decision that
       * was deliberately reversed. What must survive any restyle is that two
       * different kinds never look identical: compare every card's silhouette
       * (width/height/border-radius/border widths) together with its chip text
       * and chip mark colour. Two kinds that agree on all three are
       * indistinguishable, and that is a regression whatever drew them. */
      var signatures = cards.map(function (card, index) {
        var cs = window.getComputedStyle(card)
        var kindEl = card.querySelector('.pg-node-kind')
        return {
          kind: kinds[index],
          text: kindEl ? String(kindEl.textContent || '').trim() : '',
          /* Silhouette + the kind mark, deliberately WITHOUT the label text:
           * labels differ per kind by definition, so including them would make
           * the comparison tautological and it would never catch anything. */
          sig: [
            Math.round(cs.width), Math.round(cs.height), cs.borderTopLeftRadius,
            cs.borderLeftWidth, cs.borderRightWidth, cs.borderTopStyle,
            String(cs.getPropertyValue('--pg-kind-mark')).trim()
          ].join('|')
        }
      })
      var clashes = []
      for (var a = 0; a < signatures.length; a += 1) {
        for (var b = a + 1; b < signatures.length; b += 1) {
          if (signatures[a].sig === signatures[b].sig && signatures[a].kind !== signatures[b].kind) {
            clashes.push(signatures[a].kind + ' looks like ' + signatures[b].kind)
          }
        }
      }
      var blankChip = signatures.filter(function (s) { return !s.text })
      add('palette.distinct', clashes.length === 0 && blankChip.length === 0,
        clashes.length ? clashes.join('; ')
          : blankChip.length ? blankChip.length + ' card(s) with no kind label'
            : signatures.length + ' kinds pairwise distinct (silhouette + label + mark)')

      var centres = rects.map(function (entry) {
        return entry.r.top + entry.r.height / 2
      })
      var spread = Math.max.apply(null, centres) - Math.min.apply(null, centres)
      add('palette.row', spread <= 6,
        'vertical centres spread ' + round(spread) + 'px' + (spread <= 6 ? ' (one row)' : ' (not a row)'))
    }

    /* The gate control is a product rule, not a fixture flag: a run parked on
     * a person must offer the control that releases it, and no other kind. */
    var run = fixture.run || {}
    var cursorNode = null
    for (var n = 0; n < fixture.nodes.length; n += 1) {
      if (fixture.nodes[n].id === run.cursor) cursorNode = fixture.nodes[n]
    }
    var onGate = (run.status === 'running' || run.status === 'blocked') &&
      cursorNode !== null && cursorNode.kind === 'human'
    if (onGate) {
      var gateButton = null
      var buttons = Array.prototype.slice.call(document.querySelectorAll('.pg-bar .pg-btn'))
      for (var b = 0; b < buttons.length; b += 1) {
        if (buttons[b].textContent.trim() === context.t('action.releaseGate')) gateButton = buttons[b]
      }
      add('gate.control', gateButton !== null,
        gateButton ? 'the release control is in the toolbar: ' + gateButton.textContent.trim()
          : 'a run is parked on ' + run.cursor + ' but no release control is painted')
    } else {
      skip('gate.control', 'the cursor is not on a human node in this fixture')
    }

    /* -- 6. the inspector pane, when this route shows it ------------- */
    if (view === 'node') {
      var pane = document.querySelector('aside.pg-side')
      var inspector = document.querySelector('aside.pg-side .pg-insp')
      var selected = document.querySelector('.pg-node.is-selected')
      add('pane.rendered', !!inspector && !!selected,
        inspector
          ? 'Inspector painted for ' + (selected ? selected.getAttribute('data-node-id') : '(nothing selected)')
          : 'aside.pg-side has no .pg-insp: ' +
            (pane ? pane.textContent.trim().slice(0, 80) : 'no aside at all'))
      if (inspector) {
        var paneText = inspector.textContent.trim()
        add('pane.content', paneText.length > 20,
          paneText.replace(/\s+/g, ' ').slice(0, 90))
      }
    }

    return finish(checks, {
      view: view,
      fixture: fixture.id,
      scale: round(k, 4),
      cards: cards.length,
      edges: edges.length,
      offViewportInk: offViewport.length
    })
  }

  function finish(checks, stats) {
    var failed = checks.filter(function (c) { return c.status === 'fail' })
    var passed = checks.filter(function (c) { return c.status === 'pass' })
    var skipped = checks.filter(function (c) { return c.status === 'skip' })
    return {
      pass: failed.length === 0,
      checks: checks,
      stats: stats,
      total: passed.length,
      failed: failed.length,
      skipped: skipped.length
    }
  }

  function format(report) {
    var lines = []
    lines.push('DEMO SELF-CHECK  ' + (report.pass ? 'PASS' : 'FAIL') + '  ' +
      report.total + '/' + (report.total + report.failed) + ' assertions' +
      (report.skipped ? ' (' + report.skipped + ' skipped)' : ''))
    lines.push('route  view=' + report.stats.view + '  graph=' + report.stats.fixture +
      (report.stats.scale === undefined ? '' : '  scale=' + report.stats.scale +
        '  cards=' + report.stats.cards + '  edges=' + report.stats.edges))
    lines.push('')
    report.checks.forEach(function (check) {
      lines.push('[' + (check.status === 'pass' ? 'pass' : check.status === 'skip' ? 'skip' : 'FAIL') + '] ' +
        pad(check.id, 18) + ' ' + check.detail)
    })
    return lines.join('\n')
  }

  function pad(text, width) {
    var out = String(text)
    while (out.length < width) out += ' '
    return out
  }

  window.__demoSelfCheck = run
  window.__demoSelfCheckFormat = format
})()
