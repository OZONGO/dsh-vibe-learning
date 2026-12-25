import { scan, repair, toBlocks, VIEW_KINDS, answerText } from '../shared/parse.js'
import { pickStarters } from '../shared/starters.js'
import { repairSvgSource, svgWithNamespace, sanitizeSvgStyle } from '../shared/svg-source.js'
import { waitForJob, unwrap, sleep } from '../shared/job-wait.js'
import { nextChangeCursor, changeFrameNeedsTopicRefresh } from '../shared/change-stream.js'
import { plainText, locateMark, trimRange, mergeMarks } from '../shared/marks.js'
import { createClientRemoteContribution, REMOTE_NAMESPACE } from '../host/remote.js'
import { zh, en } from './dictionary.js'

window.__ModuleLoader__.load({
  id: '@ozongo/dsh-vibe-learning',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useRef, useMemo, useCallback, useSyncExternalStore, Fragment } = React
    const h = React.createElement
    const NS = 'vibeLearning'
    let tr = (key) => key
    // Which page of a step-by-step figure we last showed: kept for the page session
    // so re-entering a page returns to the same step instead of resetting to 1.
    const stepMemory = new Map()

    /* ------------------------------------------------------------------ */
    /* helpers                                                             */
    /* ------------------------------------------------------------------ */

    const cls = (...parts) => parts.filter(Boolean).join(' ')
    const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    const plain = plainText
    const short = (text, n) => {
      const t = plain(text)
      return t.length > n ? t.slice(0, n) + '…' : t
    }
    const arr = (value) => (Array.isArray(value) ? value : [])
    const safeUrl = (url) => (/^https?:\/\//i.test(String(url ?? '')) ? String(url) : '')

    function ago(iso, t) {
      const value = Date.parse(iso)
      if (!value) return ''
      const sec = (Date.now() - value) / 1000
      if (sec < 60) return t('common.today')
      if (sec < 3600) return Math.floor(sec / 60) + 'm'
      if (sec < 86400) return Math.floor(sec / 3600) + 'h'
      if (sec < 172800) return '1d'
      const d = new Date(value)
      return `${d.getMonth() + 1}/${d.getDate()}`
    }

    // Slow safety-net polling interval used only when the invalidation stream is unavailable.
    const FALLBACK_HOME_POLL_MS = 2500
    const FALLBACK_PREPARING_POLL_MS = 3000

    function pageQAs(topic, thread) {
      const id = thread || ''
      return arr(topic?.qas).filter((qa) => (qa.thread || '') === id)
    }

    function qaById(topic, id) {
      return arr(topic?.qas).find((qa) => qa.id === id) || null
    }

    function anchorOf(topic, thread) {
      if (!thread) return null
      const q = arr(topic?.qas).find((x) => x.thread === thread && x.anchor)
      return q ? q.anchor : null
    }

    function retellOf(topic, thread) {
      if (!thread || thread === '~r') return null
      const q = arr(topic?.qas).find((x) => x.thread === thread && x.retell)
      return q ? q.retell : null
    }

    function parentOf(topic, thread) {
      if (!thread || thread === '~r') return ''
      if (retellOf(topic, thread)) return '~r'
      const an = anchorOf(topic, thread)
      const src = an && qaById(topic, an.qa)
      return src ? (src.thread || '') : ''
    }

    function pathTo(topic, thread) {
      const out = []
      for (let x = thread, n = 0; x && n < 50; n++) {
        out.unshift(x)
        x = parentOf(topic, x)
      }
      return out
    }

    function retellPages(topic) {
      const seen = new Set()
      const out = []
      for (const qa of arr(topic?.qas)) {
        if (qa.retell && qa.thread && !seen.has(qa.thread)) {
          seen.add(qa.thread)
          out.push(qa.thread)
        }
      }
      return out
    }

    function pageLabel(topic, thread) {
      if (!thread) return topic?.title || ''
      if (thread === '~r') return tr('topic.retellGroup')
      const r = retellOf(topic, thread)
      if (r) {
        const src = qaById(topic, r.qa)
        return src ? src.q : ''
      }
      const an = anchorOf(topic, thread)
      return an ? plain(an.text) : ''
    }

    function notesOn(topic, qaId) {
      const seen = new Set()
      const out = []
      for (const qa of arr(topic?.qas)) {
        if (qa.anchor && qa.anchor.qa === qaId && qa.thread && !seen.has(qa.thread)) {
          seen.add(qa.thread)
          out.push({ thread: qa.thread, anchor: qa.anchor })
        }
      }
      return out.sort((a, b) => Number(a.anchor.start) - Number(b.anchor.start))
    }

    function allPages(topic) {
      const root = { thread: '', kind: 'root', label: topic?.title || '', qas: pageQAs(topic, '') }
      const threads = []
      const seen = new Set()
      for (const qa of arr(topic?.qas)) {
        const thread = qa.thread || ''
        if (!thread || seen.has(thread)) continue
        seen.add(thread)
        threads.push(thread)
      }
      const notes = threads.filter((t) => !retellOf(topic, t)).map((thread) => ({
        thread,
        kind: 'note',
        label: pageLabel(topic, thread),
        qas: pageQAs(topic, thread),
      }))
      const retells = threads.filter((t) => retellOf(topic, t)).map((thread) => ({
        thread,
        kind: 'retell',
        label: pageLabel(topic, thread),
        qas: pageQAs(topic, thread),
      }))
      return [root, ...notes, ...retells]
    }

    /* ------------------------------------------------------------------ */
    /* SVG sanitising and Markdown                                         */
    /* ------------------------------------------------------------------ */

    let svgSeq = 0
    function parseSvgDocument(source) {
      if (typeof DOMParser === 'undefined') return null
      let doc
      try {
        doc = new DOMParser().parseFromString(source, 'image/svg+xml')
      } catch {
        return null
      }
      if (!doc || doc.querySelector('parsererror')) return null
      const svg = doc.documentElement
      if (!svg || svg.localName !== 'svg') return null
      return doc
    }
    function sanitizeSvg(source) {
      const raw = String(source ?? '')
      if (!/^\s*<svg[\s>]/i.test(raw) || typeof DOMParser === 'undefined') return ''
      // Model SVGs follow the answer-spec examples and omit xmlns. Parsed as
      // image/svg+xml, those elements have namespaceURI === null and the guard
      // below would delete every child. Declare the namespace before parsing.
      let doc = parseSvgDocument(svgWithNamespace(raw))
      if (!doc) doc = parseSvgDocument(svgWithNamespace(repairSvgSource(raw)))
      if (!doc) return ''
      const svg = doc.documentElement
      // Local names are compared lower-cased: XML keeps source casing, and HTML
      // re-parsing of dangerouslySetInnerHTML is case-insensitive.
      const banned = new Set([
        'script', 'style', 'foreignobject', 'image', 'a', 'iframe', 'object', 'embed',
        'audio', 'video', 'link', 'meta', 'base', 'form', 'input', 'button', 'textarea',
        'select', 'option', 'template', 'portal', 'frame', 'frameset', 'applet',
      ])
      const bannedAttrs = new Set([
        'src', 'srcset', 'srcdoc', 'formaction', 'action', 'background', 'poster', 'dynsrc', 'lowsrc', 'ping', 'xml:base',
      ])
      const prefix = 'vl' + (++svgSeq) + '-'
      const idMap = new Map()
      // Include the root <svg> itself: querySelectorAll('*') never matches documentElement.
      const all = [svg, ...svg.querySelectorAll('*')]
      for (const el of all) {
        if (!el.hasAttribute('id')) continue
        const old = el.getAttribute('id')
        if (!old) continue
        const next = prefix + old
        idMap.set(old, next)
        el.setAttribute('id', next)
      }
      const rewrite = (value) => {
        let next = value.trim()
        next = next.replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/gi, (m, id) => (idMap.has(id) ? `url(#${idMap.get(id)})` : m))
        next = next.replace(/^#([^\s]+)$/, (m, id) => (idMap.has(id) ? `#${idMap.get(id)}` : m))
        return next
      }
      for (const el of all) {
        if (el !== svg && el.namespaceURI !== 'http://www.w3.org/2000/svg' && el.namespaceURI !== 'http://www.w3.org/1999/xlink') {
          el.remove()
          continue
        }
        const tag = String(el.localName || '').toLowerCase()
        if (banned.has(tag)) {
          el.remove()
          continue
        }
        for (const attr of [...el.attributes]) {
          const name = attr.name.toLowerCase()
          let value = String(attr.value ?? '')
          if (name.startsWith('on') || bannedAttrs.has(name)) {
            el.removeAttribute(attr.name)
            continue
          }
          if (name === 'style') {
            const cleaned = sanitizeSvgStyle(value)
            if (!cleaned) { el.removeAttribute(attr.name); continue }
            value = cleaned
            el.setAttribute(attr.name, value)
          }
          if ((name === 'href' || name === 'xlink:href') && !value.trim().startsWith('#')) {
            el.removeAttribute(attr.name)
            continue
          }
          if (/(?:^|[\s('":])(?:javascript|data|vbscript)\s*:/i.test(value)) {
            el.removeAttribute(attr.name)
            continue
          }
          if (/url\(\s*['"]?(?!#)/i.test(value)) {
            el.removeAttribute(attr.name)
            continue
          }
          if (/expression\s*\(/i.test(value)) {
            el.removeAttribute(attr.name)
            continue
          }
          if (value.includes('#')) el.setAttribute(attr.name, rewrite(value))
        }
      }
      svg.removeAttribute('width')
      svg.removeAttribute('height')
      svg.setAttribute('preserveAspectRatio', svg.getAttribute('preserveAspectRatio') || 'xMidYMid meet')
      svg.setAttribute('role', 'img')
      return new XMLSerializer().serializeToString(svg)
    }

    function renderInline(text, keyPrefix = 'i') {
      const source = String(text ?? '')
      const parts = []
      const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|\*[^*\n]+\*)/g
      let last = 0
      let match
      let i = 0
      while ((match = pattern.exec(source))) {
        if (match.index > last) parts.push(source.slice(last, match.index))
        const token = match[0]
        if (token.startsWith('**')) {
          parts.push(h('strong', { key: `${keyPrefix}-b-${i++}` }, token.slice(2, -2)))
        } else if (token.startsWith('`')) {
          parts.push(h('code', { key: `${keyPrefix}-c-${i++}`, className: 'vl-inline-code' }, token.slice(1, -1)))
        } else if (token.startsWith('[')) {
          const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token)
          parts.push(h('a', { key: `${keyPrefix}-a-${i++}`, href: m ? m[2] : '#', target: '_blank', rel: 'noopener noreferrer' }, m ? m[1] : token))
        } else {
          parts.push(h('em', { key: `${keyPrefix}-i-${i++}` }, token.slice(1, -1)))
        }
        last = match.index + token.length
      }
      if (last < source.length) parts.push(source.slice(last))
      return parts
    }

    function renderMarkdown(md, keyPrefix = 'm') {
      const source = String(md ?? '').replace(/\r\n/g, '\n')
      const out = []
      const chunks = source.split(/```/)
      for (let c = 0; c < chunks.length; c++) {
        const chunk = chunks[c]
        if (!chunk) continue
        if (c % 2 === 1) {
          const firstBreak = chunk.indexOf('\n')
          const code = firstBreak >= 0 ? chunk.slice(firstBreak + 1) : chunk
          out.push(h('pre', { key: `${keyPrefix}-code-${c}`, className: 'vl-code-block' }, h('code', null, code.replace(/\n$/, ''))))
          continue
        }
        const paragraphs = chunk.split(/\n{2,}/)
        for (let p = 0; p < paragraphs.length; p++) {
          const para = paragraphs[p].trim()
          if (!para) continue
          const lines = para.split('\n')
          const heading = /^(#{1,4})\s+(.*)$/.exec(lines[0])
          if (heading && lines.length === 1) {
            const level = Math.min(4, heading[1].length) + 2
            out.push(h('h' + level, { key: `${keyPrefix}-h-${c}-${p}`, className: 'vl-md-heading' }, renderInline(heading[2], `${keyPrefix}-h-${c}-${p}`)))
          } else if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
            out.push(h('ul', { key: `${keyPrefix}-ul-${c}-${p}`, className: 'vl-md-list' },
              lines.map((line, li) => h('li', { key: li }, renderInline(line.replace(/^\s*[-*]\s+/, ''), `${keyPrefix}-li-${c}-${p}-${li}`)))))
          } else {
            const children = []
            lines.forEach((line, li) => {
              if (li) children.push(h('br', { key: `${keyPrefix}-br-${c}-${p}-${li}` }))
              children.push(...renderInline(line, `${keyPrefix}-t-${c}-${p}-${li}`))
            })
            out.push(h('p', { key: `${keyPrefix}-p-${c}-${p}`, className: 'vl-md-p' }, children))
          }
        }
      }
      return out
    }

    /* ------------------------------------------------------------------ */
    /* CSS                                                                 */
    /* ------------------------------------------------------------------ */

    const CSS = `
.vl-root {
  --vl-bg: var(--dsw-alias-bg-base, #ffffff);
  --vl-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --vl-surface-2: var(--dsw-alias-bg-layer-2, #f5f6f8);
  --vl-border: var(--dsw-alias-border-l1, #e2e5ea);
  --vl-border-2: var(--dsw-alias-border-l2, #cdd2da);
  --vl-text: var(--dsw-alias-label-primary, #1f2328);
  --vl-text-2: var(--dsw-alias-label-secondary, #6b7280);
  --vl-accent: var(--dsw-alias-brand-primary, #4d6bfe);
  --vl-accent-soft: color-mix(in srgb, var(--vl-accent) 12%, var(--vl-surface));
  --vl-soft: color-mix(in srgb, var(--vl-text) 5%, var(--vl-surface));
  --vl-ok: var(--dsw-alias-state-success-primary, #15803d);
  --vl-warn: var(--dsw-alias-state-warn-primary, #b45309);
  --vl-error: var(--dsw-alias-state-error-primary, #b91c1c);
  /* Palette aliases the answer prompt lets figures use (style="fill:var(--accent)"). */
  --ink: var(--vl-text);
  --ink-2: var(--vl-text-2);
  --ink-3: color-mix(in srgb, var(--vl-text-2) 72%, var(--vl-surface));
  --rule: var(--vl-border);
  --sheet: var(--vl-surface);
  --paper: var(--vl-surface-2);
  --code-bg: var(--vl-soft);
  --accent: var(--vl-accent);
  --accent-soft: var(--vl-accent-soft);
  --marker: color-mix(in srgb, #f5c84c 42%, var(--vl-surface));
  --ok: var(--vl-ok);
  --r-causes: #d97706;
  --r-contrast: #dc2626;
  color: var(--vl-text);
  background: var(--vl-bg);
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: calc(var(--dsh-frame-top-clearance, 24px) + 12px) 24px 48px;
  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
  container-type: inline-size;
}
.vl-root *, .vl-root *::before, .vl-root *::after { box-sizing: border-box; }
.vl-root :where(button, textarea, input, select) { font: inherit; color: inherit; }
.vl-root button { cursor: pointer; }
.vl-root [hidden] { display: none !important; }
.vl-shell { max-width: 1240px; margin: 0 auto; }
.vl-btn {
  border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text);
  border-radius: 8px; padding: 5px 10px; line-height: 1.35; font-size: 12.5px;
  transition: border-color .12s, background .12s, color .12s;
}
.vl-btn:hover { border-color: var(--vl-border-2); background: var(--vl-soft); }
.vl-btn:disabled { opacity: .5; cursor: default; }
.vl-root .vl-btn.primary { background: var(--vl-accent); border-color: var(--vl-accent); color: var(--vl-bg); }
.vl-root .vl-btn.primary:hover { filter: brightness(.95); }
.vl-btn.ghost { background: transparent; border-color: transparent; color: var(--vl-text-2); }
.vl-btn.ghost:hover { background: var(--vl-soft); color: var(--vl-text); }
.vl-btn.danger { color: var(--vl-error); }
.vl-btn.small { padding: 3px 8px; font-size: 12px; }
.vl-input, .vl-textarea, .vl-select {
  border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text);
  border-radius: 8px; padding: 7px 10px; outline: none; width: 100%;
}
.vl-input:focus, .vl-textarea:focus, .vl-select:focus { border-color: var(--vl-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--vl-accent) 18%, transparent); }
.vl-textarea { resize: vertical; min-height: 40px; }
.vl-muted { color: var(--vl-text-2); }
.vl-small { font-size: 12px; }
.vl-error { color: var(--vl-error); }
.vl-row { display: flex; align-items: center; gap: 8px; }
.vl-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.vl-grow { flex: 1; min-width: 0; }
.vl-hidden { display: none !important; }
.vl-home { max-width: 900px; margin: 0 auto; padding-top: 4vh; }
.vl-home-title { font-size: 28px; line-height: 1.25; margin: 0 0 20px; text-align: center; font-weight: 600; letter-spacing: .01em; }
.vl-home-head { position: relative; }
.vl-home-settings { position: absolute; right: 0; top: 6px; }
.vl-home-ask { display: flex; align-items: flex-end; gap: 8px; border: 1px solid var(--vl-border); border-radius: 18px; background: var(--vl-surface); padding: 8px 8px 8px 18px; box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 8px 28px rgba(0,0,0,.05); }
.vl-home-ask:focus-within { border-color: color-mix(in srgb, var(--vl-accent) 55%, var(--vl-border)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--vl-accent) 12%, transparent), 0 8px 28px rgba(0,0,0,.05); }
.vl-home-ask textarea { flex: 1; min-width: 0; border: 0; background: transparent; resize: none; padding: 7px 0; font-size: 17px; line-height: 1.5; max-height: 180px; outline: none; }
.vl-root .vl-round-send { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border: 0; border-radius: 50%; background: var(--vl-accent); color: var(--vl-bg); padding: 0; }
.vl-root .vl-round-send:disabled { background: color-mix(in srgb, var(--vl-text-2) 30%, var(--vl-surface)); color: var(--vl-surface); cursor: default; }
.vl-home-starters { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.vl-starter { border: 1px solid var(--vl-border); border-radius: 999px; background: var(--vl-surface); padding: 7px 14px; font-size: 13px; color: var(--vl-text-2); }
.vl-starter:hover { border-color: var(--vl-accent); color: var(--vl-text); }
.vl-section-title { font-size: 12px; font-weight: 500; color: var(--vl-text-2); margin: 32px 2px 10px; }
.vl-home-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.vl-card { position: relative; border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 14px 16px; display: flex; flex-direction: column; gap: 5px; min-height: 108px; }
.vl-card.clickable { cursor: pointer; }
.vl-card.clickable:hover { border-color: color-mix(in srgb, var(--vl-accent) 40%, var(--vl-border)); box-shadow: 0 8px 24px rgba(0,0,0,.05); }
.vl-card-title { font-size: 15px; font-weight: 600; line-height: 1.4; }
.vl-card-text { font-size: 13px; color: var(--vl-text-2); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 20px; }
.vl-card-meta { font-size: 12px; color: var(--vl-text-2); margin-top: auto; padding-right: 48px; }
.vl-card-delete { position: absolute; right: 10px; bottom: 10px; border: 0; background: var(--vl-surface); color: var(--vl-text-2); font-size: 12px; padding: 2px 5px; border-radius: 5px; }
.vl-card-delete:hover, .vl-card-delete.arm { color: var(--vl-error); }
.vl-review-banner { margin-top: 24px; border: 1px solid color-mix(in srgb, var(--vl-accent) 35%, var(--vl-border)); background: var(--vl-accent-soft); border-radius: 14px; padding: 14px 16px; display: flex; align-items: center; gap: 14px; }
.vl-review-banner b { font-size: 15px; display: block; }
.vl-review-banner p { margin: 2px 0 0; color: var(--vl-text-2); font-size: 12.5px; }
.vl-model-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.vl-model-card { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 12px 14px; cursor: pointer; display: flex; flex-direction: column; gap: 6px; }
.vl-model-card:hover { border-color: color-mix(in srgb, var(--vl-accent) 40%, var(--vl-border)); }
.vl-model-card svg { display: block; width: 100%; height: auto; max-height: 220px; }
.vl-model-card b { font-size: 13.5px; }
.vl-model-card span { font-size: 12px; color: var(--vl-text-2); }
.vl-topic-topbar { position: sticky; top: 0; z-index: 30; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; padding: 8px 0; background: var(--vl-bg); }
.vl-topic-header { position: sticky; top: 0; z-index: 30; margin-bottom: 16px; background: var(--vl-bg); }
.vl-topic-header .vl-topic-topbar { position: static; margin-bottom: 0; }
.vl-topic-panel { max-height: 55vh; overflow: auto; margin-bottom: 4px; }
.vl-topic-title { font-size: 16px; font-weight: 600; border: 0; background: transparent; padding: 4px 6px; border-radius: 6px; text-align: left; }
.vl-topic-title:hover { background: var(--vl-soft); }
.vl-topic-actions { margin-left: auto; display: flex; flex-wrap: wrap; gap: 6px; }
.vl-banner { border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 10px; padding: 9px 12px; font-size: 12.5px; margin-bottom: 12px; color: var(--vl-text-2); }
.vl-banner.error { color: var(--vl-error); border-color: color-mix(in srgb, var(--vl-error) 30%, var(--vl-border)); }
.vl-topic-grid { display: grid; grid-template-columns: 190px minmax(0, 1fr) 290px; gap: 22px; align-items: start; }
.vl-toc { position: sticky; top: 58px; max-height: calc(100vh - 120px); overflow: auto; padding-right: 4px; }
.vl-toc-title { margin: 0 0 8px; font-size: 12px; color: var(--vl-text-2); }
.vl-toc-list, .vl-toc-list ul { list-style: none; margin: 0; padding: 0; }
.vl-toc-list ul { margin-left: 12px; border-left: 1px solid var(--vl-border); padding-left: 6px; }
.vl-toc-item { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: var(--vl-text-2); padding: 5px 8px; border-radius: 6px; font-size: 12.5px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-toc-item:hover { background: var(--vl-soft); color: var(--vl-text); }
.vl-toc-item.now { background: var(--vl-accent-soft); color: var(--vl-accent); }
.vl-toc-item.root { font-weight: 600; color: var(--vl-text); }
.vl-toc-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-left: 6px; vertical-align: middle; }
.vl-main { min-width: 0; }
.vl-main-box { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 20px 22px; }
.vl-page-head { margin-bottom: 16px; }
.vl-page-quote { border-left: 3px solid var(--vl-accent); padding: 6px 0 6px 12px; color: var(--vl-text-2); font-size: 13px; }
.vl-page-head h1 { font-size: 18px; margin: 0 0 6px; line-height: 1.35; }
.vl-color-select { position: relative; display: inline-block; }
.vl-root .vl-color-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text); border-radius: 8px; padding: 3px 8px; font-size: 12px; line-height: 1.4; }
.vl-root .vl-color-btn:hover { border-color: var(--vl-border-2); background: var(--vl-soft); }
.vl-color-swatch { flex: none; width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.16); }
.vl-color-swatch.none { background: transparent; box-shadow: inset 0 0 0 1px var(--vl-border-2); }
.vl-color-caret { color: var(--vl-text-2); font-size: 10px; }
.vl-color-menu { position: absolute; top: calc(100% + 4px); left: 0; z-index: 35; min-width: 132px; padding: 4px; border: 1px solid var(--vl-border); border-radius: 9px; background: var(--vl-surface); box-shadow: 0 10px 28px rgba(0,0,0,.18); display: flex; flex-direction: column; gap: 2px; }
.vl-root .vl-color-option { display: flex; align-items: center; gap: 7px; width: 100%; border: 0; background: transparent; color: var(--vl-text); padding: 5px 8px; border-radius: 6px; font-size: 12.5px; text-align: left; white-space: nowrap; }
.vl-root .vl-color-option:hover { background: var(--vl-soft); }
.vl-root .vl-color-option.on { background: var(--vl-accent-soft); color: var(--vl-accent); }
.vl-qa { padding: 16px 0; border-top: 1px solid var(--vl-border); }
.vl-qa:first-of-type { border-top: 0; }
.vl-question { font-weight: 600; margin-bottom: 10px; line-height: 1.55; }
.vl-answer { position: relative; }
.vl-qa-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.vl-answer-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.vl-md-p { margin: 0 0 8px; }
.vl-md-p:last-child { margin-bottom: 0; }
.vl-md-heading { margin: 10px 0 6px; font-size: 15px; }
.vl-md-list { margin: 4px 0 8px; padding-left: 22px; }
.vl-inline-code { background: var(--vl-soft); padding: 1px 4px; border-radius: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }
.vl-code-block { background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; overflow: auto; font-size: 12.5px; }
.vl-view { margin: 10px 0 12px; border: 1px solid var(--vl-border); border-radius: 10px; padding: 10px 12px; background: var(--vl-surface); }
.vl-view-title { font-size: 12px; color: var(--vl-text-2); margin-bottom: 6px; }
.vl-svg-wrap svg { display: block; width: 100%; height: auto; max-height: 620px; overflow: visible; fill: var(--vl-text); font-family: inherit; }
.vl-svg-wrap { overflow: auto; }
.vl-steps-bar { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.vl-steps-dots { display: flex; gap: 4px; flex: 1; justify-content: center; }
.vl-step-dot { width: 6px; height: 6px; border-radius: 50%; border: 0; padding: 0; background: var(--vl-border-2); }
.vl-step-dot.on { background: var(--vl-accent); }
.vl-step-caption { font-size: 13px; color: var(--vl-text-2); margin-bottom: 6px; }
.vl-step-off { display: none !important; }
.vl-step-said { opacity: .38; }
.vl-compare { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.vl-compare th, .vl-compare td { border: 1px solid var(--vl-border); padding: 6px 8px; text-align: left; vertical-align: top; }
.vl-compare th { background: var(--vl-soft); font-weight: 600; }
.vl-instance-code { margin: 0; background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; overflow: auto; font-size: 12.5px; line-height: 1.55; }
.vl-instance-line { display: block; }
.vl-instance-line.mk { background: var(--vl-accent-soft); }
.vl-instance-line i { display: inline-block; width: 22px; color: var(--vl-text-2); font-style: normal; user-select: none; }
.vl-instance-notes { margin: 6px 0 0; padding-left: 22px; font-size: 12.5px; color: var(--vl-text-2); }
.vl-formula { font-family: ui-monospace, Consolas, monospace; font-size: 15px; background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; text-align: center; }
.vl-parts { margin: 6px 0 0; font-size: 12.5px; }
.vl-parts div { display: flex; gap: 8px; }
.vl-parts dt { font-weight: 600; min-width: 24px; }
.vl-parts dd { margin: 0; color: var(--vl-text-2); }
.vl-saved-btn { display: inline-flex; flex-direction: column; align-items: flex-start; border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 8px; padding: 6px 10px; margin: 5px 0; font-size: 12.5px; }
.vl-saved-btn small { color: var(--vl-text-2); }
.vl-keep-btn { position: absolute; right: 6px; top: 6px; border: 1px solid var(--vl-border); background: var(--vl-surface); border-radius: 7px; font-size: 11.5px; padding: 3px 7px; color: var(--vl-text-2); }
.vl-keep-btn.on { color: var(--vl-accent); border-color: var(--vl-accent); }
.vl-figure-host { position: relative; }
.vl-hl { background: color-mix(in srgb, var(--vl-warn) 35%, transparent); color: inherit; border-radius: 2px; cursor: pointer; }
.vl-cm { text-decoration: underline; text-decoration-color: var(--vl-accent); text-underline-offset: 3px; cursor: pointer; }
.vl-cm.on { background: var(--vl-accent-soft); }
.vl-rail { position: relative; min-width: 0; }
.vl-rail-title { margin: 0 0 4px; font-size: 12px; color: var(--vl-text-2); }
.vl-note-card { position: absolute; left: 0; top: 0; width: 100%; border: 1px solid var(--vl-border); border-radius: 10px; background: var(--vl-surface); padding: 10px 12px; font-size: 12.5px; cursor: pointer; transition: top .18s ease, border-color .12s; }
.vl-note-card.on { border-color: var(--vl-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--vl-accent) 12%, transparent); }
.vl-note-quote { color: var(--vl-text-2); border-left: 2px solid var(--vl-border-2); padding-left: 8px; margin-bottom: 6px; white-space: pre-wrap; }
.vl-note-answer { margin: 6px 0; }
.vl-note-body { max-height: 250px; overflow: hidden; }
.vl-note-card.on .vl-note-body { max-height: none; }
.vl-cq { font-weight: 600; margin: 8px 0 3px; }
.vl-ca { display: flex; flex-direction: column; gap: 8px; }
.vl-note-input { min-height: 34px; }
.vl-note-card:not(.on) .vl-note-input { display: none; }
.vl-note-foot { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.vl-composer { margin-top: 18px; border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 8px 8px 8px 14px; display: flex; align-items: flex-end; gap: 8px; }
.vl-composer textarea { flex: 1; min-width: 0; border: 0; background: transparent; resize: none; padding: 5px 0; line-height: 1.5; max-height: 160px; outline: none; }
.vl-status { color: var(--vl-text-2); font-size: 12px; margin: 6px 2px 0; }
.vl-pending { opacity: .9; }
.vl-pending .vl-status { margin-top: 8px; }
.vl-empty { text-align: center; padding: 28px 12px 10px; }
.vl-empty h1 { font-size: 22px; margin: 0 0 6px; }
.vl-empty p { margin: 0 auto 14px; max-width: 600px; color: var(--vl-text-2); }
.vl-starter-list { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.vl-settings { border: 1px solid var(--vl-border); border-radius: 12px; background: var(--vl-surface); padding: 12px 14px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 12px; }
.vl-settings h3 { margin: 0; font-size: 14px; }
.vl-settings-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.vl-settings-row label { font-size: 12px; color: var(--vl-text-2); }
.vl-settings-row select, .vl-settings-row input { min-width: 140px; width: auto; }
.vl-file-list { display: flex; flex-direction: column; gap: 4px; }
.vl-file-btn { display: flex; justify-content: space-between; gap: 8px; text-align: left; border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 7px; padding: 6px 8px; font-size: 12.5px; }
.vl-modal-mask { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.38); display: grid; place-items: center; padding: 24px; }
.vl-modal { width: min(960px, 96vw); max-height: 86vh; overflow: auto; background: var(--vl-surface); border: 1px solid var(--vl-border); border-radius: 14px; padding: 16px 18px; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
.vl-modal-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.vl-modal-head h2 { margin: 0; font-size: 16px; flex: 1; }
.vl-map-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
.vl-map-card { border: 1px solid var(--vl-border); border-radius: 10px; padding: 9px 10px; background: var(--vl-surface); }
.vl-map-card b { display: block; font-size: 12.5px; margin-bottom: 4px; color: var(--vl-text-2); }
.vl-map-q { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 4px 5px; border-radius: 5px; font-size: 12px; color: var(--vl-text); }
.vl-map-q:hover { background: var(--vl-soft); }
.vl-mapview { position: fixed; inset: 0; z-index: 60; background: var(--vl-bg); display: flex; flex-direction: column; }
.vl-map-head { display: flex; align-items: center; gap: 12px; padding: 10px 20px; border-bottom: 1px solid var(--vl-border); background: var(--vl-surface); }
.vl-map-head b { flex: 1; font-size: 14px; }
.vl-map-scroll { flex: 1; min-height: 0; overflow: auto; padding: 28px 32px 40px; }
.vl-map-scroll.vl-panning, .vl-map-scroll.vl-panning * { cursor: grabbing; user-select: none; }
.vl-mm { position: relative; }
.vl-mm svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.vl-mm path { fill: none; stroke: var(--vl-border-2); stroke-width: 1.4; }
.vl-mm path.vl-pm { stroke-dasharray: 3 3; }
.vl-mblock { position: absolute; display: flex; flex-direction: column; background: var(--vl-surface); border: 1.5px solid var(--vl-border); border-radius: 10px; overflow: hidden; }
.vl-mblock.vl-mcur { box-shadow: 0 0 0 2px var(--vl-accent); }
.vl-mb-h, .vl-mb-q { flex: none; display: flex; align-items: center; width: 100%; border: 0; background: none; text-align: left; color: var(--vl-text); }
.vl-mb-h span, .vl-mb-q span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.vl-mb-h { padding: 4px 14px; font-size: 12px; line-height: 1.4; color: var(--vl-text-2); border-bottom: 1px solid var(--vl-border); }
.vl-mb-q { padding: 4px 12px; font-size: 13px; line-height: 1.4; }
.vl-mb-q + .vl-mb-q { border-top: 1px solid var(--vl-border); }
.vl-mb-h:hover, .vl-mb-q:hover { background: var(--vl-soft); }
.vl-mn { position: absolute; display: flex; align-items: center; text-align: left; border: 1.5px solid var(--vl-border); background: var(--vl-surface); border-radius: 9px; padding: 4px 10px; font-size: 13px; line-height: 1.4; color: var(--vl-text); }
.vl-mn span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.vl-mn:hover { border-color: var(--vl-accent); }
.vl-mmark { border: 0; border-radius: 3px; background: var(--marker); color: var(--vl-text); font-size: 12.5px; }
.vl-review-page { max-width: 820px; margin: 0 auto; }
.vl-review-card { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 18px 20px; }
.vl-review-q { font-size: 17px; font-weight: 600; line-height: 1.5; margin: 8px 0 14px; }
.vl-review-answer { border-top: 1px solid var(--vl-border); margin-top: 14px; padding-top: 14px; }
.vl-review-rating { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.vl-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 80; background: var(--vl-text); color: var(--vl-bg); border-radius: 999px; padding: 8px 16px; font-size: 12.5px; box-shadow: 0 8px 30px rgba(0,0,0,.25); }
.vl-toolbar { position: fixed; z-index: 70; display: flex; gap: 4px; background: var(--vl-surface); border: 1px solid var(--vl-border-2); border-radius: 8px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
.vl-toolbar button { border: 0; background: transparent; padding: 5px 8px; border-radius: 5px; font-size: 12px; }
.vl-toolbar button:hover { background: var(--vl-soft); }
.vl-quiz { margin-top: 12px; border: 1px solid var(--vl-border); border-radius: 10px; background: var(--vl-soft); padding: 12px; }
.vl-quiz h4 { margin: 0 0 4px; font-size: 13px; }
.vl-quiz-q { margin: 10px 0 4px; font-weight: 600; font-size: 13px; }
.vl-quiz-choice { display: flex; gap: 6px; align-items: flex-start; margin: 4px 0; font-size: 12.5px; }
.vl-quiz-feedback { margin-top: 6px; font-size: 12.5px; border-left: 3px solid var(--vl-border-2); padding-left: 8px; }
.vl-quiz-feedback.ok { border-color: var(--vl-ok); }
.vl-quiz-feedback.bad { border-color: var(--vl-error); }
.vl-quiz textarea { min-height: 48px; }
.vl-sidebar-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary, #4d6bfe); margin-left: 4px; vertical-align: middle; }
@container (max-width: 1050px) {
  .vl-topic-grid { grid-template-columns: 170px minmax(0, 1fr); }
  .vl-rail { grid-column: 2; position: static; }
  .vl-note-card { position: static; width: auto; margin-bottom: 10px; }
}
@container (max-width: 760px) {
  .vl-topic-grid { grid-template-columns: minmax(0, 1fr); }
  .vl-toc { display: none; }
  .vl-rail { grid-column: 1; }
  .vl-main-box { padding: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .vl-root * { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
`

    function installStyles() {
      const id = 'vl-styles'
      let el = document.getElementById(id)
      if (!el) {
        el = document.createElement('style')
        el.id = id
        el.textContent = CSS
        document.head.appendChild(el)
      }
      return () => {
        if (el && el.parentNode) el.parentNode.removeChild(el)
      }
    }

    /* ------------------------------------------------------------------ */
    /* blocks                                                              */
    /* ------------------------------------------------------------------ */

    function StepsBlock({ block, onOpenFile, keepable, onKeep, kept, stepKey }) {
      const steps = arr(block.steps)
      const [index, setIndex] = useState(() => {
        const remembered = stepKey ? stepMemory.get(stepKey) : undefined
        return Number.isInteger(remembered) ? remembered : 0
      })
      const rootRef = useRef(null)
      const layer = typeof block.svg === 'string'
      const safe = useMemo(() => layer ? sanitizeSvg(block.svg) : '', [block.svg])
      const total = Math.max(1, steps.length)
      const current = Math.max(0, Math.min(total - 1, index))
      const currentStep = steps[current] || {}
      const stepSafe = useMemo(
        () => !layer && typeof currentStep.svg === 'string' ? sanitizeSvg(currentStep.svg) : '',
        [layer, currentStep.svg],
      )
      const setStep = (n) => {
        const v = Math.max(0, Math.min(total - 1, n))
        if (stepKey) stepMemory.set(stepKey, v)
        setIndex(v)
      }

      useEffect(() => {
        const root = rootRef.current
        if (!root || !layer) return
        root.querySelectorAll('[data-step]').forEach((el) => {
          const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(el.getAttribute('data-step') || '')
          if (!m) return
          const start = Number(m[1])
          const end = m[2] == null ? Infinity : Number(m[2])
          el.classList.toggle('vl-step-off', current + 1 < start || current + 1 > end)
        })
        root.querySelectorAll('[data-say]').forEach((el) => {
          const n = Number.parseInt(el.getAttribute('data-say') || '', 10)
          if (!n) return
          el.classList.toggle('vl-step-off', current + 1 < n)
          el.classList.toggle('vl-step-said', current + 1 > n)
        })
      }, [current, safe, layer])

      const hasCaption = steps.some((step) => step && typeof step.md === 'string' && step.md.trim())
      return h('div', { className: 'vl-view vl-steps' },
        block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
        hasCaption && currentStep.md ? h('div', { className: 'vl-step-caption' }, renderMarkdown(currentStep.md, 'step')) : null,
        layer
          ? h('div', { className: 'vl-svg-wrap', ref: rootRef, dangerouslySetInnerHTML: { __html: safe } })
          : (stepSafe
              ? h('div', { className: 'vl-svg-wrap', dangerouslySetInnerHTML: { __html: stepSafe } })
              : null),
        h('div', { className: 'vl-steps-bar' },
          h('button', { type: 'button', className: 'vl-btn small', disabled: current === 0, onClick: () => setStep(current - 1) }, '←'),
          h('div', { className: 'vl-steps-dots' },
            Array.from({ length: total }, (_, i) => h('button', {
              key: i, type: 'button', className: cls('vl-step-dot', i === current && 'on'),
              'aria-label': String(i + 1), onClick: () => setStep(i),
            }))),
          h('button', { type: 'button', className: 'vl-btn small', disabled: current >= total - 1, onClick: () => setStep(current + 1) }, '→'),
        ),
        keepable ? h('button', { type: 'button', className: cls('vl-keep-btn', kept && 'on'), onClick: onKeep }, kept ? '★' : '☆') : null,
      )
    }

    function CompareBlock({ block }) {
      const items = arr(block.items).slice(0, 4)
      const rows = arr(block.rows).slice(0, 8)
      return h('div', { className: 'vl-view' },
        block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
        h('table', { className: 'vl-compare' },
          h('thead', null, h('tr', null, h('th', null, ''), items.map((it, i) => h('th', { key: i }, it.name)))),
          h('tbody', null, rows.map((r, i) => h('tr', { key: i },
            h('th', null, r.aspect),
            items.map((_, j) => h('td', { key: j }, arr(r.values)[j] ?? ''))))),
        ),
        block.bottom ? h('p', { className: 'vl-md-p', style: { marginTop: 8 } }, block.bottom) : null,
      )
    }

    function InstanceBlock({ block }) {
      if (typeof block.code === 'string' && block.code.trim()) {
        const lines = block.code.replace(/\n$/, '').split('\n').slice(0, 60)
        const marks = new Map(arr(block.marks).filter((m) => Number.isInteger(m.line)).map((m, i) => [m.line, i + 1]))
        return h('div', { className: 'vl-view' },
          block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
          h('pre', { className: 'vl-instance-code' }, lines.map((line, i) => h('span', { key: i, className: cls('vl-instance-line', marks.has(i + 1) && 'mk') },
            h('i', null, String(i + 1)), line, marks.has(i + 1) ? ' ' + marks.get(i + 1) : ''))),
          arr(block.marks).length ? h('ol', { className: 'vl-instance-notes' }, arr(block.marks).map((m, i) => h('li', { key: i }, tr('topic.lineNote', { n: m.line, note: m.note || '' })))) : null,
        )
      }
      return h('div', { className: 'vl-view' },
        block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
        h('dl', { className: 'vl-parts' }, arr(block.rows).slice(0, 12).map((r, i) => h('div', { key: i }, h('dt', null, r.label), h('dd', null, r.value)))),
      )
    }

    function FormulaBlock({ block }) {
      return h('div', { className: 'vl-view' },
        block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
        h('div', { className: 'vl-formula' }, String(block.tex || '')),
        arr(block.parts).length ? h('dl', { className: 'vl-parts' }, arr(block.parts).map((p, i) => h('div', { key: i }, h('dt', null, p.sym), h('dd', null, p.means)))) : null,
        block.read ? h('p', { className: 'vl-md-p', style: { marginTop: 8 } }, block.read) : null,
      )
    }

    class VlErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      componentDidCatch(error) {
        try { console.error('[vibe-learning] render failed', error) } catch { /* ignore */ }
      }
      render() {
        if (this.state.error) {
          const tt = this.props.t || tr
          return h('div', { className: 'vl-error vl-crash' },
            h('span', null, tt('common.crash')),
            h('button', { type: 'button', className: 'vl-btn small', onClick: () => this.setState({ error: null }) }, tt('common.retry')),
          )
        }
        return this.props.children
      }
    }

    function ViewBlock({ block, onOpenFile, keepable, onKeep, stepKey }) {
      // Hooks must run unconditionally for every block kind.
      const drawSafe = useMemo(() => (block && block.kind === 'draw' ? sanitizeSvg(block.svg) : ''), [block && block.kind, block && block.svg])
      if (block.kind === 'draw') {
        const kept = !!block.kept
        return h('div', { className: 'vl-view vl-figure-host' },
          block.title ? h('div', { className: 'vl-view-title' }, block.title) : null,
          h('div', { className: 'vl-svg-wrap', dangerouslySetInnerHTML: { __html: drawSafe } }),
          keepable ? h('button', { type: 'button', className: cls('vl-keep-btn', kept && 'on'), onClick: onKeep }, kept ? '★' : '☆') : null,
        )
      }
      if (block.kind === 'steps') return h(StepsBlock, { block, onOpenFile, keepable: false, onKeep, kept: false, stepKey })
      if (block.kind === 'compare') return h(CompareBlock, { block })
      if (block.kind === 'instance') return h(InstanceBlock, { block })
      if (block.kind === 'formula') return h(FormulaBlock, { block })
      return null
    }

    function Blocks({ blocks, onOpenFile, keepable = false, onKeep = () => {}, stepKey = '' }) {
      return arr(blocks).map((block, i) => {
        if (!block) return null
        if (block.t === 'text') return h('div', { key: i, className: 'vl-md' }, renderMarkdown(block.md, 'b' + i))
        if (block.t === 'view') return h(VlErrorBoundary, { key: i, t: tr },
          h(ViewBlock, {
            block, onOpenFile,
            keepable, onKeep: () => onKeep(i),
            stepKey: stepKey ? stepKey + ':' + i : '',
          }),
        )
        if (block.t === 'saved') {
          const name = String(block.path || '').replace(/^\.?\/?files\//, '')
          return h('button', { key: i, type: 'button', className: 'vl-saved-btn', onClick: () => onOpenFile(name) },
            tr('topic.savedFiles', { name }), block.note ? h('small', null, block.note) : null)
        }
        return null
      })
    }

    /* ------------------------------------------------------------------ */
    /* pending / parsed answer helpers                                     */
    /* ------------------------------------------------------------------ */

    function partialBlocks(text) {
      const { objs, tail } = scan(text)
      const blocks = toBlocks(objs, '')
      if (tail >= 0) {
        const o = repair(text.slice(tail))
        if (o && typeof o === 'object') {
          if (o.t === 'text' && typeof o.md === 'string' && o.md.trim()) blocks.push({ t: 'text', md: o.md })
          else if (o.t === 'view') {
            const extra = toBlocks([o], '')
            if (extra.length) blocks.push(...extra)
          }
        }
      }
      return blocks
    }

    /* ------------------------------------------------------------------ */
    /* Home                                                                */
    /* ------------------------------------------------------------------ */

    function ModelCard({ model, onOpen, t }) {
      const svg = useMemo(() => sanitizeSvg(model.svg), [model.svg])
      return h('div', { className: 'vl-model-card', role: 'button', tabIndex: 0, onClick: onOpen, onKeyDown: (e) => { if (e.key === 'Enter') onOpen() } },
        h('div', { className: 'vl-svg-wrap', dangerouslySetInnerHTML: { __html: svg } }),
        h('b', null, model.title || t('home.models')),
        h('span', null, [model.topicTitle, ago(model.at, t)].filter(Boolean).join(' · ')),
      )
    }

    function HomeSettingsDialog({ t, deps, onClose }) {
      const [catalog, setCatalog] = useState(null)
      const [loaded, setLoaded] = useState(false)
      const [provider, setProvider] = useState('')
      const [modelId, setModelId] = useState('')
      const [effort, setEffort] = useState('')
      const [mode, setMode] = useState('project')
      const [folders, setFolders] = useState([])
      const [folderInput, setFolderInput] = useState('')
      const [busy, setBusy] = useState(false)
      const [saved, setSaved] = useState(false)
      const [error, setError] = useState('')

      useEffect(() => {
        let alive = true
        let catalogRequest
        try {
          catalogRequest = deps.modelsApi().catalog().then((response) => unwrap(response)).catch(() => ({ groups: [] }))
        } catch {
          catalogRequest = Promise.resolve({ groups: [] })
        }
        Promise.all([deps.call('getSettings').catch(() => null), catalogRequest]).then(([settings, cat]) => {
          if (!alive) return
          setCatalog(cat || { groups: [] })
          if (settings) {
            setProvider(settings.defaultModel?.provider || '')
            setModelId(settings.defaultModel?.model || '')
            setEffort(settings.defaultModel?.reasoningEffort || '')
            setMode(settings.defaultPermission?.mode || 'project')
            setFolders(arr(settings.defaultPermission?.folders))
          }
          setLoaded(true)
        })
        return () => { alive = false }
      }, [deps])

      const groups = arr(catalog?.groups)
      const group = groups.find((g) => g.id === provider)
      const models = arr(group?.models)
      const modelInfo = models.find((m) => m.id === modelId)
      const efforts = arr(modelInfo?.reasoning?.efforts)
      const providerMissing = !!provider && !groups.some((g) => g.id === provider)
      const modelMissing = !!modelId && !models.some((m) => m.id === modelId)
      const effortMissing = !!effort && !efforts.some((e) => e.id === effort)

      const chooseProvider = (value) => {
        setProvider(value)
        setSaved(false)
        if (!value) { setModelId(''); setEffort(''); return }
        const g = groups.find((x) => x.id === value)
        const first = g?.models?.[0]
        setModelId(first?.id || '')
        setEffort(first?.reasoning?.defaultEffort || '')
      }

      const addFolder = (value) => {
        const v = String(value ?? '').trim()
        if (!v) return
        setFolders((prev) => prev.includes(v) ? prev : [...prev, v])
        setFolderInput('')
      }

      const pickFolder = async () => {
        try {
          const picked = await deps.pickDirectory?.()
          if (picked) addFolder(picked)
        } catch {
          /* manual path input remains available */
        }
      }

      const save = async () => {
        setBusy(true)
        setSaved(false)
        setError('')
        try {
          const defaultModel = provider && modelId ? { provider, model: modelId, ...(effort ? { reasoningEffort: effort } : {}) } : null
          await deps.call('setSettings', { defaultModel, defaultPermission: { mode, folders } })
          setSaved(true)
        } catch (e) {
          setError(e?.message || t('common.failed'))
        }
        setBusy(false)
      }

      return h('div', { className: 'vl-modal-mask', onClick: onClose },
        h('div', { className: 'vl-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('topic.settings'), style: { width: 'min(640px, 96vw)' }, onClick: (e) => e.stopPropagation() },
          h('div', { className: 'vl-modal-head' },
            h('h2', null, t('topic.settings')),
            h('button', { type: 'button', className: 'vl-btn small', onClick: onClose }, t('common.close')),
          ),
          !loaded ? h('p', { className: 'vl-status' }, t('common.loading')) : h(Fragment, null,
            h('p', { className: 'vl-small vl-muted', style: { marginTop: 0 } }, t('settings.defaultsHint')),
            h('div', { className: 'vl-settings-row' },
              h('label', null, t('topic.model')),
              h('select', { className: 'vl-select', value: provider, onChange: (e) => chooseProvider(e.target.value) },
                h('option', { value: '' }, t('topic.modelDefault')),
                providerMissing ? h('option', { key: '__missing_provider', value: provider }, provider + ' — ' + t('topic.modelUnavailableOption')) : null,
                groups.map((g) => h('option', { key: g.id, value: g.id }, g.name || g.id)),
              ),
              provider ? h('select', { className: 'vl-select', value: modelId, onChange: (e) => { setModelId(e.target.value); setEffort(''); setSaved(false) } },
                modelMissing ? h('option', { key: '__missing_model', value: modelId }, modelId + ' — ' + t('topic.modelUnavailableOption')) : null,
                models.map((m) => h('option', { key: m.id, value: m.id }, m.name || m.id)),
              ) : null,
              provider ? h('select', { className: 'vl-select', value: effort, onChange: (e) => { setEffort(e.target.value); setSaved(false) } },
                h('option', { value: '' }, t('topic.auto')),
                effortMissing ? h('option', { key: '__missing_effort', value: effort }, effort + ' — ' + t('topic.modelUnavailableOption')) : null,
                efforts.map((e) => h('option', { key: e.id, value: e.id }, e.name || e.id)),
              ) : null,
            ),
            h('div', { className: 'vl-settings-row', style: { marginTop: 8 } },
              h('label', null, t('topic.permission')),
              h('select', { className: 'vl-select', value: mode, onChange: (e) => { setMode(e.target.value); setSaved(false) } },
                h('option', { value: 'project' }, t('topic.perm.project')),
                h('option', { value: 'folders' }, t('topic.perm.folders')),
                h('option', { value: 'computer' }, t('topic.perm.computer')),
              ),
            ),
            mode === 'folders' ? h('div', { style: { marginTop: 8 } },
              folders.length ? h('div', { className: 'vl-wrap', style: { marginBottom: 6 } }, folders.map((folder) => h('span', { key: folder, className: 'vl-btn small' },
                folder,
                h('button', { type: 'button', className: 'vl-btn small ghost', style: { padding: '0 3px', marginLeft: 4 }, onClick: () => { setFolders((prev) => prev.filter((x) => x !== folder)); setSaved(false) } }, '×'),
              ))) : null,
              h('div', { className: 'vl-row' },
                h('input', { className: 'vl-input', value: folderInput, placeholder: t('topic.folderPlaceholder'), onChange: (e) => setFolderInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addFolder(folderInput) } } }),
                h('button', { type: 'button', className: 'vl-btn small', onClick: () => addFolder(folderInput) }, t('topic.addFolder')),
                deps.pickDirectory ? h('button', { type: 'button', className: 'vl-btn small', onClick: pickFolder }, '…') : null,
              ),
            ) : null,
            error ? h('p', { className: 'vl-error' }, error) : null,
            h('div', { className: 'vl-row', style: { marginTop: 12 } },
              h('button', { type: 'button', className: 'vl-btn primary', disabled: busy, onClick: save }, busy ? t('common.saving') : t('common.save')),
              saved ? h('span', { className: 'vl-small vl-muted' }, t('settings.saved')) : null,
            ),
          ),
        ),
      )
    }

    function HomeView({ deps, t, snap, store }) {
      const data = snap.homeData
      const [q, setQ] = useState('')
      const [starterIds] = useState(() => pickStarters())
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [delArm, setDelArm] = useState('')
      const [deleting, setDeleting] = useState('')
      const delTimer = useRef(0)
      const areaRef = useRef(null)

      useEffect(() => {
        if (!data) deps.refreshHome()
      }, [data, deps])

      useEffect(() => {
        const el = areaRef.current
        if (!el) return
        el.style.height = 'auto'
        el.style.height = Math.min(180, el.scrollHeight + 2) + 'px'
      }, [q])

      const topics = data?.topics ?? []
      const models = data?.models ?? []
      const due = data?.dueCount ?? 0

      const start = async (text) => {
        const value = String(text ?? '').trim()
        if (!value || busy) return
        setBusy(true)
        setError('')
        try {
          const res = await deps.call('createTopic', { q: value })
          setQ('')
          store.set({ route: { kind: 'topic', topicId: res.topicId, page: '', focusQa: '', ask: value } })
          deps.refreshHome()
        } catch (e) {
          setError(e?.message || t('common.failed'))
          setBusy(false)
        }
      }

      const armDelete = (id) => {
        window.clearTimeout(delTimer.current)
        setDelArm(id)
        if (id) delTimer.current = window.setTimeout(() => setDelArm(''), 5000)
      }

      const deleteTopic = async (id) => {
        if (delArm !== id) { armDelete(id); return }
        armDelete('')
        setDeleting(id)
        setError('')
        try {
          await deps.call('deleteTopic', { topicId: id })
          await deps.refreshHome()
        } catch (e) {
          setError(e?.message || t('home.deleteFailed'))
        }
        setDeleting('')
      }

      return h('div', { className: 'vl-home' },
        h('div', { className: 'vl-home-head' },
          h('h1', { className: 'vl-home-title' }, t('title')),
          h('button', { type: 'button', className: 'vl-btn small vl-home-settings', onClick: () => setSettingsOpen(true) }, t('topic.settings')),
        ),
        h('form', { className: 'vl-home-ask', onSubmit: (e) => { e.preventDefault(); start(q) } },
          h('textarea', {
            ref: areaRef,
            rows: 1,
            value: q,
            placeholder: t('home.placeholder'),
            'aria-label': t('home.placeholder'),
            onChange: (e) => setQ(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                start(q)
              }
            },
          }),
          h('button', { type: 'submit', className: 'vl-round-send', disabled: busy || !q.trim(), 'aria-label': t('home.send') }, busy ? '…' : '↑'),
        ),
        h('div', { className: 'vl-home-starters' },
          starterIds.map((i) => h('button', {
            key: i,
            type: 'button',
            className: 'vl-starter',
            disabled: busy,
            onClick: () => { setQ(t('home.starter.' + i)); areaRef.current?.focus() },
          }, t('home.starter.' + i))),
        ),
        error ? h('p', { className: 'vl-error', style: { margin: '10px 4px 0' } }, error) : null,
        due > 0 ? h('div', { className: 'vl-review-banner' },
          h('div', { className: 'vl-grow' },
            h('b', null, t('home.reviewDue')),
            h('p', null, t('home.reviewIntro')),
          ),
          h('button', { type: 'button', className: 'vl-btn primary', onClick: () => store.set({ route: { kind: 'review' } }) }, t('home.startReview')),
        ) : null,
        topics.length ? h(Fragment, null,
          h('p', { className: 'vl-section-title' }, t('home.myLearning')),
          h('div', { className: 'vl-home-grid' }, topics.map((topic) => h('div', {
            key: topic.id,
            className: 'vl-card clickable',
            role: 'button',
            tabIndex: 0,
            onClick: () => store.set({ route: { kind: 'topic', topicId: topic.id, page: '', focusQa: '' } }),
            onKeyDown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) store.set({ route: { kind: 'topic', topicId: topic.id, page: '', focusQa: '' } }) },
          },
            h('div', { className: 'vl-card-title' }, topic.title),
            h('div', { className: 'vl-card-text' }, topic.preparing ? t('home.preparing') : (topic.prepError ? t('home.prepError') + ' · ' + topic.scope : (topic.last || topic.scope))),
            h('div', { className: 'vl-card-meta' }, [
              topic.count ? t('home.questionCount', { n: topic.count }) : '',
              topic.preparing ? t('home.preparing') : '',
              ago(topic.at, t),
            ].filter(Boolean).join(' · ')),
            h('button', {
              type: 'button', className: cls('vl-card-delete', delArm === topic.id && 'arm'),
              disabled: deleting === topic.id,
              onClick: (e) => { e.stopPropagation(); deleteTopic(topic.id) },
            }, deleting === topic.id ? t('home.deleting') : delArm === topic.id ? t('home.confirmDelete') : t('home.delete')),
          ))),
        ) : null,
        models.length ? h(Fragment, null,
          h('p', { className: 'vl-section-title' }, t('home.models')),
          h('div', { className: 'vl-model-grid' }, models.map((m, i) => h(ModelCard, {
            key: m.topicId + ':' + m.qaId + ':' + m.index,
            model: m, t,
            onOpen: () => store.set({ route: { kind: 'topic', topicId: m.topicId, page: m.thread || '', focusQa: m.qaId } }),
          }))),
        ) : null,
        settingsOpen ? h(HomeSettingsDialog, { t, deps, onClose: () => setSettingsOpen(false) }) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* selection, highlights and anchors                                   */
    /* ------------------------------------------------------------------ */

    const SVG_NS = 'http://www.w3.org/2000/svg'

    function textOffset(root, node, offset) {
      const r = document.createRange()
      r.setStart(root, 0)
      r.setEnd(node, offset)
      return r.toString().length
    }

    const locate = locateMark

    function wrapRange(root, start, end, make) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n)
      let pos = 0
      for (const node of nodes) {
        const len = node.data.length
        const a = Math.max(start, pos) - pos
        const b = Math.min(end, pos + len) - pos
        pos += len
        if (b <= a || !node.data.slice(a, b).trim()) continue
        let target = node
        if (a > 0) target = target.splitText(a)
        if (b - a < target.data.length) target.splitText(b - a)
        const wrapper = make(target.parentNode.namespaceURI === SVG_NS)
        target.parentNode.insertBefore(wrapper, target)
        wrapper.appendChild(target)
      }
    }

    function clearDecorations(root) {
      if (!root) return
      root.querySelectorAll('.vl-hl, .vl-cm').forEach((el) => {
        const parent = el.parentNode
        if (!parent) return
        while (el.firstChild) parent.insertBefore(el.firstChild, el)
        parent.removeChild(el)
      })
      root.normalize()
    }

    function applyDecorations(root, qa, notes, activeNote, includeAnchors = true) {
      if (!root) return
      clearDecorations(root)
      const full = root.textContent
      arr(qa?.marks).forEach((mark, i) => {
        const loc = locate(full, mark)
        if (!loc) return
        wrapRange(root, loc[0], loc[1], (svg) => {
          const el = svg ? document.createElementNS(SVG_NS, 'tspan') : document.createElement('mark')
          el.setAttribute('class', 'vl-hl')
          el.dataset.mark = String(i)
          el.dataset.in = 'a'
          return el
        })
      })
      if (includeAnchors) {
        for (const n of notes) {
          const loc = locate(full, n.anchor)
          if (!loc) continue
          wrapRange(root, loc[0], loc[1], (svg) => {
            const el = svg ? document.createElementNS(SVG_NS, 'tspan') : document.createElement('span')
            el.setAttribute('class', 'vl-cm' + (activeNote === n.thread ? ' on' : ''))
            el.dataset.thread = n.thread
            return el
          })
        }
      }
    }

    function selectionInfo() {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null
      const range = sel.getRangeAt(0)
      const at = (node) => {
        const el = node.nodeType === 1 ? node : node.parentElement
        return el && el.closest('.vl-answer, .vl-question')
      }
      const startRoot = at(range.startContainer)
      if (!startRoot || startRoot !== at(range.endContainer)) return null
      const qaEl = startRoot.closest('[data-qa-id]')
      if (!qaEl) return null
      const text = sel.toString()
      if (!text.trim()) return null
      return {
        qaId: qaEl.dataset.qaId,
        in: startRoot.classList.contains('vl-question') ? 'q' : 'a',
        start: textOffset(startRoot, range.startContainer, range.startOffset),
        end: textOffset(startRoot, range.endContainer, range.endOffset),
        full: startRoot.textContent,
        rect: range.getBoundingClientRect(),
      }
    }

    /* ------------------------------------------------------------------ */
    /* self-test                                                           */
    /* ------------------------------------------------------------------ */

    function SelfTestPanel({ open, qa, topic, t, deps, onRefresh, onToast, onClose }) {
      const [quiz, setQuiz] = useState(null)
      const [answers, setAnswers] = useState({})
      const [results, setResults] = useState(null)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [statusKey, setStatusKey] = useState('thinking')
      const [grading, setGrading] = useState(false)
      const startedRef = useRef(false)

      const generate = useCallback(async () => {
        setLoading(true)
        setError('')
        setQuiz(null)
        setResults(null)
        setAnswers({})
        setStatusKey('thinking')
        try {
          const res = await deps.call('generateSelfTest', { topicId: topic.id, qaId: qa.id })
          const out = await waitForJob(deps.api, res.jobId, (job) => { if (job.statusKey) setStatusKey(job.statusKey) })
          setQuiz(out.quiz)
        } catch (e) {
          setError(t('topic.quizFailed'))
        }
        setLoading(false)
      }, [deps, topic.id, qa.id, t])

      useEffect(() => {
        if (!open) { startedRef.current = false; return }
        if (!startedRef.current && !quiz && !loading) {
          startedRef.current = true
          generate()
        }
      }, [open, quiz, loading, generate])

      const submit = async () => {
        if (!quiz) return
        for (const q of quiz.questions) {
          if (!String(answers[q.id] ?? '').trim()) { onToast(t('topic.quizNeedAnswer')); return }
        }
        setGrading(true)
        setError('')
        try {
          const res = await deps.call('submitSelfTest', { topicId: topic.id, quizId: quiz.id, answers })
          const out = await waitForJob(deps.api, res.jobId, (job) => { if (job.statusKey) setStatusKey(job.statusKey) })
          setResults(out.results)
          setQuiz(out.quiz)
          const allCorrect = arr(out.results).length > 0 && arr(out.results).every((r) => r.correct === true)
          onToast(allCorrect ? t('topic.quizNoWrong') : t('topic.quizSubmitted'))
          await onRefresh()
        } catch (e) {
          setError(e?.message || t('common.failed'))
        }
        setGrading(false)
      }

      if (!open) return null
      return h('div', { className: 'vl-quiz' },
        h('div', { className: 'vl-row' },
          h('h4', { className: 'vl-grow' }, t('topic.selfTestTitle')),
          h('button', { type: 'button', className: 'vl-btn small ghost', onClick: onClose }, t('topic.quizClose')),
        ),
        h('p', { className: 'vl-small vl-muted', style: { margin: '2px 0 0' } }, t('topic.selfTestIntro')),
        loading ? h('p', { className: 'vl-status' }, t('topic.job' + (statusKey === 'writing' ? 'Writing' : statusKey === 'researching' ? 'Researching' : 'Thinking')) + '…') : null,
        error ? h('div', { className: 'vl-row' },
          h('p', { className: 'vl-error vl-grow' }, error),
          !loading && !quiz ? h('button', { type: 'button', className: 'vl-btn small', onClick: generate }, t('common.retry')) : null,
        ) : null,
        quiz ? h('div', null,
          quiz.questions.map((q) => {
            const result = results?.find((r) => r.id === q.id)
            return h('div', { key: q.id },
              h('div', { className: 'vl-quiz-q' }, q.prompt),
              q.kind === 'choice'
                ? h('div', null, arr(q.choices).map((choice) => h('label', { key: choice.id, className: 'vl-quiz-choice' },
                    h('input', {
                      type: 'radio',
                      name: `${quiz.id}-${q.id}`,
                      checked: answers[q.id] === choice.id,
                      disabled: !!results,
                      onChange: () => setAnswers((prev) => ({ ...prev, [q.id]: choice.id })),
                    }),
                    h('span', null, choice.text),
                  )))
                : h('textarea', {
                    className: 'vl-textarea',
                    placeholder: t('topic.quizShort'),
                    value: answers[q.id] || '',
                    disabled: !!results,
                    onChange: (e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value })),
                  }),
              result ? h('div', { className: cls('vl-quiz-feedback', result.correct ? 'ok' : 'bad') },
                h('b', null, result.correct ? t('topic.correct') : t('topic.incorrect')),
                ' ', result.feedback || '',
                !result.correct && q.kind === 'short' ? h('div', { className: 'vl-small vl-muted' }, t('topic.modelAnswer') + ': ' + q.answer) : null,
                !result.correct && q.kind === 'choice' ? h('div', { className: 'vl-small vl-muted' }, t('topic.correctAnswer') + ': ' + (arr(q.choices).find((c) => c.id === q.answer)?.text || q.answer)) : null,
              ) : null,
            )
          }),
          !results ? h('button', { type: 'button', className: 'vl-btn primary', disabled: grading, onClick: submit }, grading ? t('topic.grading') : t('topic.submitTest')) : null,
          results ? h('button', { type: 'button', className: 'vl-btn small', style: { marginTop: 10 }, onClick: generate }, t('topic.quizAgain')) : null,
        ) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* one Q&A                                                             */
    /* ------------------------------------------------------------------ */

    function QAArticle({ qa, topic, t, deps, activeNote, isRetellPage, focus, focusMark, focusToken, draftAnchor, onRefresh, onToast, onOpenFile }) {
      const qRef = useRef(null)
      const aRef = useRef(null)
      const hostRef = useRef(null)
      const [quizOpen, setQuizOpen] = useState(false)
      const notes = useMemo(() => {
        const list = notesOn(topic, qa.id)
        if (draftAnchor && draftAnchor.anchor && !list.some((n) => n.thread === draftAnchor.thread)) {
          list.push({ thread: draftAnchor.thread, anchor: draftAnchor.anchor })
        }
        return list
      }, [topic, qa.id, draftAnchor])
      const hasReview = Object.values(topic.reviewItems || {}).some((item) => item && item.kind === 'answer' && item.qaId === qa.id && item.active !== false)

      useEffect(() => {
        const qEl = qRef.current
        if (qEl) {
          clearDecorations(qEl)
          const full = qEl.textContent
          arr(qa.qmarks).forEach((mark, i) => {
            const loc = locate(full, mark)
            if (!loc) return
            wrapRange(qEl, loc[0], loc[1], () => {
              const el = document.createElement('mark')
              el.setAttribute('class', 'vl-hl')
              el.dataset.mark = String(i)
              el.dataset.in = 'q'
              return el
            })
          })
        }
        applyDecorations(aRef.current, qa, notes, activeNote, true)
      }, [qa, topic, activeNote, notes])

      useEffect(() => {
        if (!focus || !hostRef.current) return
        const timer = window.setTimeout(() => {
          let target = null
          if (focusMark != null) target = hostRef.current.querySelector('.vl-hl[data-mark="' + focusMark.mark + '"][data-in="' + focusMark.in + '"]')
          if (target) target.scrollIntoView({ block: 'center', behavior: 'smooth' })
          else hostRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' })
        }, 80)
        return () => window.clearTimeout(timer)
      }, [focus, focusMark, focusToken])

      const toggleKeep = async (blockIndex) => {
        const blocks = arr(qa.blocks).map((block, i) => {
          if (i !== blockIndex) return block
          if (block.kept) {
            const { kept, ...rest } = block
            return rest
          }
          return { ...block, kept: new Date().toISOString() }
        })
        try {
          await deps.call('updateQA', { topicId: topic.id, qaId: qa.id, patch: { blocks } })
          onToast(qa.blocks[blockIndex]?.kept ? t('toast.keepOff') : t('toast.keepOn'))
          await onRefresh()
        } catch (e) {
          onToast(e?.message || t('common.failed'))
        }
      }

      const addReview = async () => {
        try {
          await deps.call('addToReview', { topicId: topic.id, qaId: qa.id })
          onToast(t('toast.reviewAdded'))
          await onRefresh()
          deps.refreshHome()
        } catch (e) {
          onToast(e?.message || t('common.failed'))
        }
      }

      return h('article', { className: 'vl-qa', 'data-qa-id': qa.id, ref: hostRef },
        h('div', { className: 'vl-question', ref: qRef }, qa.q),
        h('div', { className: 'vl-answer', ref: aRef },
          h(Blocks, {
            blocks: qa.blocks,
            onOpenFile,
            keepable: !!isRetellPage,
            onKeep: toggleKeep,
            stepKey: qa.id,
          }),
          qa.interrupted ? h('p', { className: 'vl-small vl-muted' }, t('topic.answerInterrupted')) : null,
        ),
        h('div', { className: 'vl-answer-actions' },
          !isRetellPage ? h('button', { type: 'button', className: 'vl-btn small', onClick: () => deps.openRetell(qa.id) }, t('topic.retell')) : null,
          h('button', { type: 'button', className: 'vl-btn small', onClick: () => setQuizOpen((v) => !v) }, t('topic.selfTest')),
          !isRetellPage ? h('button', { type: 'button', className: 'vl-btn small', disabled: hasReview, onClick: addReview }, hasReview ? t('topic.inReview') : t('topic.addReview')) : null,
        ),
        h(SelfTestPanel, { open: quizOpen, qa, topic, t, deps, onRefresh, onToast, onClose: () => setQuizOpen(false) }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* topic settings, files and map                                       */
    /* ------------------------------------------------------------------ */

    function SettingsPanel({ topic, t, deps, onRefresh, onToast }) {
      const [catalog, setCatalog] = useState(null)
      const [provider, setProvider] = useState(topic.model?.provider || '')
      const [modelId, setModelId] = useState(topic.model?.model || '')
      const [effort, setEffort] = useState(topic.model?.reasoningEffort || '')
      const [mode, setMode] = useState(topic.permission?.mode || 'project')
      const [folders, setFolders] = useState(arr(topic.permission?.folders))
      const [folderInput, setFolderInput] = useState('')
      const [busy, setBusy] = useState('')
      const modelKey = [topic.model?.provider || '', topic.model?.model || '', topic.model?.reasoningEffort || ''].join('\u0000')
      const permKey = [topic.permission?.mode || '', JSON.stringify(arr(topic.permission?.folders))].join('\u0000')

      useEffect(() => {
        setProvider(topic.model?.provider || '')
        setModelId(topic.model?.model || '')
        setEffort(topic.model?.reasoningEffort || '')
        setMode(topic.permission?.mode || 'project')
        setFolders(arr(topic.permission?.folders))
        // Depend on primitive keys, not object identity: a background refreshTopic
        // returns new objects and must not wipe the learner's unsaved edits.
      }, [topic.id, modelKey, permKey])

      useEffect(() => {
        let alive = true
        deps.modelsApi().catalog().then((response) => {
          if (!alive) return
          try { setCatalog(unwrap(response)) } catch { setCatalog({ groups: [] }) }
        }).catch(() => { if (alive) setCatalog({ groups: [] }) })
        return () => { alive = false }
      }, [deps])

      const groups = arr(catalog?.groups)
      const group = groups.find((g) => g.id === provider)
      const models = arr(group?.models)
      const modelInfo = models.find((m) => m.id === modelId)
      const efforts = arr(modelInfo?.reasoning?.efforts)
      const providerMissing = !!provider && !groups.some((g) => g.id === provider)
      const modelMissing = !!modelId && !models.some((m) => m.id === modelId)
      const effortMissing = !!effort && !efforts.some((e) => e.id === effort)

      const chooseProvider = (value) => {
        setProvider(value)
        if (!value) { setModelId(''); setEffort(''); return }
        const g = groups.find((x) => x.id === value)
        const first = g?.models?.[0]
        setModelId(first?.id || '')
        setEffort(first?.reasoning?.defaultEffort || '')
      }

      const saveModel = async () => {
        setBusy('model')
        try {
          const next = provider && modelId ? { provider, model: modelId, ...(effort ? { reasoningEffort: effort } : {}) } : null
          await deps.call('setTopicModel', { topicId: topic.id, model: next })
          onToast(t('toast.modelSaved'))
          await onRefresh()
        } catch (e) {
          onToast(e?.message || t('common.failed'))
        }
        setBusy('')
      }

      const savePermission = async () => {
        setBusy('permission')
        try {
          await deps.call('setTopicPermission', { topicId: topic.id, mode, folders })
          onToast(t('toast.permissionSaved'))
          await onRefresh()
        } catch (e) {
          onToast(e?.message || t('common.failed'))
        }
        setBusy('')
      }

      const addFolder = (value) => {
        const v = String(value ?? '').trim()
        if (!v) return
        setFolders((prev) => prev.includes(v) ? prev : [...prev, v])
        setFolderInput('')
      }

      const pickFolder = async () => {
        try {
          const picked = await deps.pickDirectory?.()
          if (picked) addFolder(picked)
        } catch {
          /* manual path input remains available */
        }
      }

      return h('div', { className: 'vl-settings' },
        h('h3', null, t('topic.settings')),
        h('div', { className: 'vl-settings-row' },
          h('label', null, t('topic.model')),
          h('select', { className: 'vl-select', value: provider, onChange: (e) => chooseProvider(e.target.value) },
            h('option', { value: '' }, t('topic.modelDefault')),
            providerMissing ? h('option', { key: '__missing_provider', value: provider }, provider + ' — ' + t('topic.modelUnavailableOption')) : null,
            groups.map((g) => h('option', { key: g.id, value: g.id }, g.name || g.id)),
          ),
          provider ? h('select', { className: 'vl-select', value: modelId, onChange: (e) => { setModelId(e.target.value); setEffort('') } },
            modelMissing ? h('option', { key: '__missing_model', value: modelId }, modelId + ' — ' + t('topic.modelUnavailableOption')) : null,
            models.map((m) => h('option', { key: m.id, value: m.id }, m.name || m.id)),
          ) : null,
          provider ? h('select', { className: 'vl-select', value: effort, onChange: (e) => setEffort(e.target.value) },
            h('option', { value: '' }, t('topic.auto')),
            effortMissing ? h('option', { key: '__missing_effort', value: effort }, effort + ' — ' + t('topic.modelUnavailableOption')) : null,
            efforts.map((e) => h('option', { key: e.id, value: e.id }, e.name || e.id)),
          ) : null,
          h('button', { type: 'button', className: 'vl-btn small', disabled: busy === 'model', onClick: saveModel }, busy === 'model' ? t('common.saving') : t('common.save')),
        ),
        h('div', { className: 'vl-settings-row' },
          h('label', null, t('topic.permission')),
          h('select', { className: 'vl-select', value: mode, onChange: (e) => setMode(e.target.value) },
            h('option', { value: 'project' }, t('topic.perm.project')),
            h('option', { value: 'folders' }, t('topic.perm.folders')),
            h('option', { value: 'computer' }, t('topic.perm.computer')),
          ),
          h('button', { type: 'button', className: 'vl-btn small', disabled: busy === 'permission', onClick: savePermission }, busy === 'permission' ? t('common.saving') : t('common.save')),
        ),
        h('p', { className: 'vl-small vl-muted', style: { margin: 0 } }, t('topic.permissionHint')),
        mode === 'folders' ? h('div', null,
          folders.length ? h('div', { className: 'vl-wrap', style: { marginBottom: 6 } }, folders.map((folder) => h('span', { key: folder, className: 'vl-btn small' },
            folder,
            h('button', { type: 'button', className: 'vl-btn small ghost', style: { padding: '0 3px', marginLeft: 4 }, onClick: () => setFolders((prev) => prev.filter((x) => x !== folder)) }, '×'),
          ))) : null,
          h('div', { className: 'vl-row' },
            h('input', { className: 'vl-input', value: folderInput, placeholder: t('topic.folderPlaceholder'), onChange: (e) => setFolderInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addFolder(folderInput) } } }),
            h('button', { type: 'button', className: 'vl-btn small', onClick: () => addFolder(folderInput) }, t('topic.addFolder')),
            deps.pickDirectory ? h('button', { type: 'button', className: 'vl-btn small', onClick: pickFolder }, '…') : null,
          ),
        ) : null,
        arr(topic.sources).length ? h('div', null,
          h('label', { className: 'vl-small vl-muted' }, t('topic.sources')),
          h('div', { className: 'vl-file-list', style: { marginTop: 4 } }, arr(topic.sources).map((source, i) => h('div', { key: i, className: 'vl-small' },
            source.url ? h('a', { href: safeUrl(source.url), target: '_blank', rel: 'noopener noreferrer' }, source.url) : h('span', null, source.path),
            source.note ? ' — ' + source.note : '',
          ))),
        ) : null,
      )
    }

    function FilesPanel({ open, topic, t, deps, onOpenFile }) {
      const [files, setFiles] = useState(null)
      const [error, setError] = useState('')
      useEffect(() => {
        if (!open) return
        let alive = true
        deps.call('listFiles', { topicId: topic.id }).then((res) => {
          if (alive) { setFiles(res.files || []); setError('') }
        }).catch((e) => { if (alive) setError(e?.message || t('common.loadFailed')) })
        return () => { alive = false }
      }, [open, topic.id, topic.updatedAt, deps, t])
      if (!open) return null
      return h('div', { className: 'vl-settings' },
        h('h3', null, t('topic.files')),
        error ? h('p', { className: 'vl-error' }, error) : null,
        files === null ? h('p', { className: 'vl-status' }, t('common.loading'))
          : files.length ? h('div', { className: 'vl-file-list' }, files.map((file) => h('button', { key: file.name, type: 'button', className: 'vl-file-btn', onClick: () => onOpenFile(file.name) },
              h('span', null, file.name), h('span', { className: 'vl-muted' }, Math.max(1, Math.round(file.size / 1024)) + ' KB'))))
          : h('p', { className: 'vl-small vl-muted', style: { margin: 0 } }, t('topic.noFiles')),
      )
    }

    function MapModal({ open, topic, t, currentPage = '', onClose, onNavigate }) {
      const scrollRef = useRef(null)
      const panRef = useRef(null)
      useEffect(() => {
        if (!open) return
        const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open, onClose])
      if (!open) return null
      const BW = 240
      const GX = 48
      const HH = 40
      const RH = 46
      const MW = 170
      const MH = 30
      const GY = 14
      const R = 8
      const colX = (d) => d * (BW + GX)
      let width = BW
      const blocks = []
      const marks = []
      const pathDs = []
      const block = (thread, d, top) => {
        const qs = pageQAs(topic, thread)
        const x = colX(d)
        width = Math.max(width, x + BW)
        const an = thread ? anchorOf(topic, thread) : null
        blocks.push({ thread, x, top, qs, an })
        let cursor = top
        qs.forEach((q, i) => {
          const kids = []
          arr(q.qmarks).forEach((m, j) => kids.push({ mark: m, i: j, w: 'q', at: Number(m.start) || 0 }))
          arr(q.marks).forEach((m, j) => kids.push({ mark: m, i: j, w: 'a', at: Number(m.start) || 0 }))
          notesOn(topic, q.id).filter((n) => pageQAs(topic, n.thread).length).forEach((n) => kids.push({ t: n.thread, at: Number(n.anchor.start) || 0 }))
          kids.sort((p1, p2) => p1.at - p2.at)
          if (!kids.length) return
          const mid = top + HH + i * RH + RH / 2
          const kx = colX(d + 1)
          const tx = x + BW + GX / 2
          const ys = []
          for (const k of kids) {
            const off = k.mark ? MH / 2 : HH / 2
            const kt = Math.max(cursor, mid - off)
            let bottom
            if (k.mark) {
              marks.push({ key: q.id + ':' + k.w + ':' + k.i, thread, qa: q.id, mark: k.i, w: k.w, text: k.mark.text, x: kx, top: kt })
              width = Math.max(width, kx + MW)
              bottom = kt + MH
            } else bottom = block(k.t, d + 1, kt)
            ys.push({ y: kt + off, k })
            cursor = bottom + GY
          }
          const last = ys[ys.length - 1].y
          pathDs.push('M' + (x + BW) + ' ' + mid + ' H' + tx + (last > mid ? ' V' + (last - R) : ''))
          for (const { y, k } of ys) {
            pathDs.push({
              mark: !!k.mark,
              d: (y > mid ? 'M' + tx + ' ' + (y - R) + ' Q' + tx + ' ' + y + ',' + (tx + R) + ' ' + y : 'M' + tx + ' ' + y) + ' H' + kx,
            })
          }
        })
        return Math.max(top + HH + qs.length * RH, cursor - GY)
      }
      const height = block('', 0, 0)
      const hasQas = arr(topic.qas).length > 0
      const colorOfThread = (thread) => {
        const q = pageQAs(topic, thread).find((x) => x.color)
        return q && q.color ? (PALETTE.find((p) => p.key === q.color) || {}).color || '' : ''
      }
      return h('div', { className: 'vl-mapview' },
        h('div', { className: 'vl-map-head' },
          h('b', null, t('topic.map')),
          h('button', { type: 'button', className: 'vl-btn small', onClick: onClose }, t('common.close')),
        ),
        h('div', {
          className: 'vl-map-scroll',
          ref: scrollRef,
          onContextMenu: (e) => e.preventDefault(),
          onPointerDown: (e) => {
            if (e.button !== 2) return
            e.preventDefault()
            const sc = scrollRef.current
            if (!sc) return
            panRef.current = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop }
            sc.classList.add('vl-panning')
            try { sc.setPointerCapture(e.pointerId) } catch { /* okay without capture */ }
          },
          onPointerMove: (e) => {
            const p = panRef.current
            if (!p) return
            const sc = scrollRef.current
            if (!sc) return
            sc.scrollLeft = p.left - (e.clientX - p.x)
            sc.scrollTop = p.top - (e.clientY - p.y)
          },
          onPointerUp: () => { panRef.current = null; scrollRef.current?.classList.remove('vl-panning') },
          onPointerCancel: () => { panRef.current = null; scrollRef.current?.classList.remove('vl-panning') },
          onLostPointerCapture: () => { panRef.current = null; scrollRef.current?.classList.remove('vl-panning') },
        },
          hasQas
            ? h('div', { className: 'vl-mm', style: { width: width + 'px', height: height + 'px' } },
                h('svg', { width, height, 'aria-hidden': true },
                  pathDs.map((p, i) => h('path', { key: i, d: typeof p === 'string' ? p : p.d, className: typeof p === 'object' && p.mark ? 'vl-pm' : undefined })),
                ),
                blocks.map((b) => {
                  const color = colorOfThread(b.thread)
                  return h('div', {
                    key: 'b:' + (b.thread || 'root') + ':' + b.top,
                    className: cls('vl-mblock', !b.thread && 'vl-mroot', b.thread === currentPage && 'vl-mcur'),
                    style: { left: b.x + 'px', top: b.top + 'px', width: BW + 'px', ...(color ? { borderColor: color, background: 'color-mix(in srgb, ' + color + ' 18%, var(--vl-surface))' } : {}) },
                  },
                    h('button', {
                      type: 'button', className: 'vl-mb-h', title: b.thread ? (b.an ? b.an.text : '') : topic.title, style: { height: HH + 'px' },
                      onClick: () => onNavigate(b.thread, ''),
                    }, h('span', null, b.thread ? '「' + plain(b.an ? b.an.text : '') + '」' : topic.title)),
                    b.qs.map((q) => h('button', {
                      key: q.id, type: 'button', className: 'vl-mb-q', title: q.q, style: { height: RH + 'px' },
                      onClick: () => onNavigate(b.thread, q.id),
                    }, h('span', null, q.q))),
                  )
                }),
                marks.map((m) => h('button', {
                  key: 'm:' + m.key, type: 'button', className: 'vl-mn vl-mmark', title: m.text,
                  style: { left: m.x + 'px', top: m.top + 'px', width: MW + 'px', height: MH + 'px' },
                  onClick: () => onNavigate(m.thread, m.qa, { mark: m.mark, in: m.w }),
                }, h('span', null, short(m.text, 40)))),
              )
            : h('p', { className: 'vl-small vl-muted' }, t('topic.mapEmpty')),
        ),
      )
    }

    const PALETTE = [
      { key: 'red', color: '#fca5a5' },
      { key: 'orange', color: '#fdba74' },
      { key: 'yellow', color: '#fde68a' },
      { key: 'green', color: '#86efac' },
      { key: 'teal', color: '#5eead4' },
      { key: 'blue', color: '#93c5fd' },
      { key: 'purple', color: '#c4b5fd' },
      { key: 'pink', color: '#f9a8d4' },
      { key: 'gray', color: '#cbd5e1' },
    ]

    function ColorSelect({ value, onChange, t }) {
      const [open, setOpen] = useState(false)
      const rootRef = useRef(null)

      useEffect(() => {
        if (!open) return
        const onDown = (e) => {
          if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
        }
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      const current = PALETTE.find((p) => p.key === value) || null
      const pick = (key) => {
        setOpen(false)
        if (key !== (value || '')) onChange(key)
      }
      const label = current ? t('topic.color.' + current.key) : t('topic.noColor')
      return h('div', { className: 'vl-color-select', ref: rootRef },
        h('button', {
          type: 'button',
          className: 'vl-color-btn',
          'aria-haspopup': 'listbox',
          'aria-expanded': open,
          'aria-label': t('topic.color') + ': ' + label,
          onClick: () => setOpen((v) => !v),
        },
          h('span', { className: cls('vl-color-swatch', !current && 'none'), style: current ? { background: current.color } : undefined }),
          h('span', { className: 'vl-color-label' }, label),
          h('span', { className: 'vl-color-caret', 'aria-hidden': true }, '▾'),
        ),
        open ? h('div', { className: 'vl-color-menu', role: 'listbox', 'aria-label': t('topic.color') },
          h('button', {
            type: 'button', role: 'option', 'aria-selected': !current,
            className: cls('vl-color-option', !current && 'on'),
            onClick: () => pick(''),
          },
            h('span', { className: 'vl-color-swatch none' }),
            h('span', null, t('topic.noColor')),
          ),
          PALETTE.map((p) => h('button', {
            key: p.key, type: 'button', role: 'option', 'aria-selected': value === p.key,
            className: cls('vl-color-option', value === p.key && 'on'),
            onClick: () => pick(p.key),
          },
            h('span', { className: 'vl-color-swatch', style: { background: p.color } }),
            h('span', null, t('topic.color.' + p.key)),
          )),
        ) : null,
      )
    }

    function NoteCard({ note, qas, pending, active, isDraft, t, onOpen, onActivate, onDelete, onAsk, onCancel, onOpenFile }) {
      const [arm, setArm] = useState(false)
      const [follow, setFollow] = useState('')
      const [sending, setSending] = useState(false)
      const timer = useRef(0)
      useEffect(() => () => window.clearTimeout(timer.current), [])
      const askDelete = () => {
        if (arm) { setArm(false); onDelete() }
        else {
          setArm(true)
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setArm(false), 4000)
        }
      }
      const send = async () => {
        const text = follow.trim()
        if (!text || pending || sending) return
        setSending(true)
        try {
          const ok = await onAsk(text)
          if (ok !== false) setFollow('')
        } catch {
          /* keep the follow-up text for retry */
        } finally {
          setSending(false)
        }
      }
      const bodyClick = (e) => {
        if (e.target.closest && e.target.closest('textarea,button,select,a,input')) return
        onActivate?.()
        if (qas.length) onOpen()
      }
      const body = qas.map((qa) => h('div', { key: qa.id },
        h('div', { className: 'vl-cq' }, qa.q),
        h('div', { className: 'vl-ca' }, h(Blocks, { blocks: qa.blocks, onOpenFile, stepKey: qa.id })),
      ))
      const pendingBody = pending ? h('div', null,
        h('div', { className: 'vl-cq' }, pending.question),
        h('div', { className: 'vl-ca' }, h(Blocks, { blocks: partialBlocks(pending.text || ''), onOpenFile })),
        h('p', { className: 'vl-status' }, t('topic.job' + (pending.statusKey === 'writing' ? 'Writing' : pending.statusKey === 'researching' ? 'Researching' : 'Thinking')) + '…'),
      ) : null
      const hasBody = qas.length > 0 || !!pending
      return h('div', {
        className: cls('vl-note-card', active && 'on'),
        'data-note-thread': note.thread,
        title: qas.length ? t('topic.noteOpen') : undefined,
        onClick: bodyClick,
      },
        h('div', { className: 'vl-note-quote' }, note.anchor.text),
        hasBody ? h('div', { className: 'vl-note-body' }, body, pendingBody) : null,
        pending ? null : h('textarea', {
          className: 'vl-textarea vl-note-input', rows: 2, placeholder: t('topic.placeholderNote'), value: follow,
          disabled: sending,
          onChange: (e) => setFollow(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send() } },
        }),
        h('div', { className: 'vl-note-foot' },
          !pending ? h('button', { type: 'button', className: 'vl-btn small primary vl-note-send', disabled: !follow.trim() || sending, onClick: send }, t('common.send')) : null,
          isDraft && !pending ? h('button', { type: 'button', className: 'vl-btn small ghost', onClick: onCancel }, t('common.cancel')) : null,
          !isDraft ? h('button', { type: 'button', className: cls('vl-btn small ghost', arm && 'danger'), onClick: askDelete }, arm ? t('common.confirmDelete') : t('common.delete')) : null,
        ),
      )
    }

    function notePages(topic, thread) {
      const out = [thread]
      for (let i = 0; i < out.length; i++) {
        for (const qa of pageQAs(topic, out[i])) {
          for (const n of notesOn(topic, qa.id)) if (!out.includes(n.thread)) out.push(n.thread)
        }
      }
      return out
    }

    function TopicView({ topicId, initialPage = '', initialFocus = '', initialAsk = '', deps, t, store }) {
      const [topic, setTopic] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [page, setPageState] = useState(initialPage || '')
      const [focusQa, setFocusQa] = useState(initialFocus || '')
      const [focusMark, setFocusMark] = useState(null)
      const [focusSeq, setFocusSeq] = useState(0)
      const [pending, setPending] = useState(null)
      const [input, setInput] = useState('')
      const [retellDraft, setRetellDraft] = useState(null)
      const [draft, setDraft] = useState(null)
      const [activeNote, setActiveNote] = useState(null)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [filesOpen, setFilesOpen] = useState(false)
      const [mapOpen, setMapOpen] = useState(false)
      const [fileModal, setFileModal] = useState(null)
      const [toolbar, setToolbar] = useState(null)
      const [toast, setToast] = useState('')
      const [noteDelArm, setNoteDelArm] = useState('')
      const toastTimer = useRef(0)
      const noteDelTimer = useRef(0)
      const mainRef = useRef(null)
      const railRef = useRef(null)
      const composerRef = useRef(null)
      const pageRef = useRef(page)
      pageRef.current = page
      const pendingRef = useRef(pending)
      pendingRef.current = pending
      const initialAskRef = useRef(false)
      const cancelRequestedRef = useRef(false)
      // Monotonic request generation: a slow getTopic response from before a newer
      // refresh (or from a previous topic) can never overwrite fresher state.
      const refreshSeq = useRef(0)
      const activeTopicRef = useRef(topicId)
      activeTopicRef.current = topicId

      const showToast = useCallback((message) => {
        setToast(message)
        window.clearTimeout(toastTimer.current)
        toastTimer.current = window.setTimeout(() => setToast(''), 3200)
      }, [])

      const refreshTopic = useCallback(async () => {
        const seq = ++refreshSeq.current
        try {
          const res = await deps.call('getTopic', { topicId })
          if (seq !== refreshSeq.current || activeTopicRef.current !== topicId) return
          setTopic(res.topic)
          setError('')
        } catch (e) {
          if (seq !== refreshSeq.current || activeTopicRef.current !== topicId) return
          setError(e?.message || t('common.loadFailed'))
        }
      }, [deps, topicId, t])

      useEffect(() => {
        let alive = true
        const seq = ++refreshSeq.current
        setLoading(true)
        deps.call('getTopic', { topicId }).then((res) => {
          if (!alive || seq !== refreshSeq.current || activeTopicRef.current !== topicId) return
          setTopic(res.topic)
          setError('')
          setLoading(false)
        }).catch((e) => {
          if (!alive || seq !== refreshSeq.current) return
          setError(e?.message || t('common.loadFailed'))
          setLoading(false)
        })
        return () => { alive = false }
      }, [topicId, deps, t])

      useEffect(() => {
        setPageState(initialPage || '')
        setFocusQa(initialFocus || '')
        setActiveNote(null)
        setRetellDraft(null)
        setDraft(null)
        setToolbar(null)
      }, [topicId, initialPage, initialFocus])

      // Host invalidation push: refresh this topic when a change event names it (or
      // is a global home change such as /learn opening a topic).
      useEffect(() => {
        if (typeof deps.subscribeTopic !== 'function') return undefined
        return deps.subscribeTopic((changedTopicId) => {
          if (!changedTopicId || changedTopicId === topicId) refreshTopic()
        })
      }, [deps, topicId, refreshTopic])

      useEffect(() => {
        if (!topic?.preparing || deps.hasChangeStream) return
        const timer = window.setInterval(() => { refreshTopic() }, FALLBACK_PREPARING_POLL_MS)
        return () => window.clearInterval(timer)
      }, [topic?.preparing, refreshTopic, deps.hasChangeStream])

      useEffect(() => {
        setToolbar(null)
        const root = mainRef.current?.closest?.('.vl-root')
        if (root) root.scrollTop = 0
      }, [page])

      useEffect(() => {
        const el = composerRef.current
        if (!el) return
        el.style.height = 'auto'
        el.style.height = Math.min(160, el.scrollHeight + 2) + 'px'
      }, [input])

      useEffect(() => {
        const root = mainRef.current?.closest?.('.vl-root')
        if (!root) return
        const onScroll = () => setToolbar(null)
        root.addEventListener('scroll', onScroll, { passive: true })
        return () => root.removeEventListener('scroll', onScroll)
      }, [topicId, topic?.id])

      useEffect(() => {
        if (!fileModal) return
        const onKey = (e) => { if (e.key === 'Escape') setFileModal(null) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [fileModal])

      useEffect(() => {
        setNoteDelArm('')
        window.clearTimeout(noteDelTimer.current)
      }, [page])

      useEffect(() => () => window.clearTimeout(noteDelTimer.current), [])

      const retellFor = useCallback((thread) => {
        const stored = retellOf(topic, thread)
        if (stored) return stored
        if (retellDraft && retellDraft.thread === thread) return retellDraft.retell
        return null
      }, [topic, retellDraft])

      const anchorFor = useCallback((thread) => {
        const stored = anchorOf(topic, thread)
        if (stored) return stored
        if (draft && draft.thread === thread) return draft.anchor
        return null
      }, [topic, draft])

      const parentFor = useCallback((thread) => {
        if (!thread || thread === '~r') return ''
        if (retellFor(thread)) return '~r'
        const an = anchorFor(thread)
        const src = an && qaById(topic, an.qa)
        return src ? (src.thread || '') : ''
      }, [topic, retellFor, anchorFor])

      const pathFor = useCallback((thread) => {
        const out = []
        for (let x = thread, n = 0; x && n < 50; n++) {
          out.unshift(x)
          x = parentFor(x)
        }
        return out
      }, [parentFor])

      const labelFor = useCallback((thread) => {
        if (!thread) return topic?.title || ''
        if (thread === '~r') return t('topic.retellGroup')
        const r = retellFor(thread)
        if (r) {
          const src = qaById(topic, r.qa)
          return src ? src.q : t('topic.retellTitle')
        }
        const an = anchorFor(thread)
        return an ? plain(an.text) : ''
      }, [topic, retellFor, anchorFor, t])

      const navigateTo = useCallback((thread, focus = '', mark = null) => {
        setPageState(thread || '')
        setFocusQa(focus || '')
        setFocusMark(mark || null)
        setFocusSeq((n) => n + 1)
        setNoteDelArm('')
        window.clearTimeout(noteDelTimer.current)
        setActiveNote(null)
        setToolbar(null)
      }, [])

      // Note cards sit beside the passage they quote (as in the original
      // vibe-learning): measure anchor positions after each render.
      useEffect(() => {
        const rail = railRef.current
        const main = mainRef.current
        if (!rail || !main) return
        const cards = Array.from(rail.querySelectorAll('[data-note-thread]'))
        if (!cards.length) { rail.style.minHeight = ''; return }
        if (getComputedStyle(cards[0]).position !== 'absolute') { rail.style.minHeight = ''; return }
        const base = rail.getBoundingClientRect().top
        const cse = window.CSS && window.CSS.escape ? window.CSS.escape : (v) => v
        const items = cards.map((c) => {
          const th = c.getAttribute('data-note-thread') || ''
          let a = null
          try { a = main.querySelector('.vl-cm[data-thread="' + cse(th) + '"]') } catch { /* ignore */ }
          return { c, want: a ? a.getBoundingClientRect().top - base - 8 : 0, h: c.offsetHeight }
        }).sort((a, b) => a.want - b.want)
        const pos = items.map((x) => x.want)
        const k = items.findIndex((x) => x.c.classList.contains('on'))
        if (k >= 0) for (let i = k - 1; i >= 0; i--) pos[i] = Math.min(pos[i], pos[i + 1] - items[i].h - 10)
        for (let i = 0; i < items.length; i++) pos[i] = Math.max(pos[i], i ? pos[i - 1] + items[i - 1].h + 10 : 0)
        items.forEach((x, i) => { x.c.style.top = Math.round(pos[i]) + 'px' })
        const last = items.length - 1
        rail.style.minHeight = Math.ceil(pos[last] + items[last].h + 24) + 'px'
      })

      const openRetell = useCallback((qaId) => {
        const existing = arr(topic?.qas).find((q) => q.retell && q.retell.qa === qaId && q.thread)
        if (existing) { navigateTo(existing.thread); return }
        if (retellDraft && retellDraft.retell?.qa === qaId) { navigateTo(retellDraft.thread); return }
        const thread = newId()
        setRetellDraft({ thread, retell: { qa: qaId } })
        navigateTo(thread)
        window.setTimeout(() => composerRef.current?.focus(), 60)
      }, [topic, retellDraft, navigateTo])

      const submitQuestion = useCallback(async (rawText, opts = {}) => {
        const question = String(rawText ?? '').trim()
        if (!question || pendingRef.current) return false
        const thread = opts.thread != null ? opts.thread : pageRef.current
        if (thread === '~r') return false
        // A draft note's passage lives in local state until its first QA is saved;
        // fall back to it so a first ask (or a retry) still carries the anchor.
        const anchor = opts.anchor || anchorFor(thread) || null
        const retell = opts.retell || retellFor(thread) || null
        setToolbar(null)
        setError('')
        if (!opts.fromCard) setInput('')
        if (!opts.fromCard && opts.thread && opts.thread !== pageRef.current) navigateTo(thread)
        const initial = { question, thread, anchor, retell, jobId: '', text: '', statusKey: 'thinking' }
        cancelRequestedRef.current = false
        setPending(initial)
        try {
          const res = await deps.call('ask', { topicId, question, thread, anchor, retell, card: !!opts.card })
          setPending((prev) => prev ? { ...prev, jobId: res.jobId } : prev)
          if (cancelRequestedRef.current) {
            cancelRequestedRef.current = false
            try { await deps.call('cancelJob', { jobId: res.jobId }) } catch { /* best effort */ }
          }
          const out = await waitForJob(deps.api, res.jobId, (job) => {
            setPending((prev) => prev ? { ...prev, text: job.text || '', statusKey: job.statusKey || prev.statusKey } : prev)
          })
          setPending(null)
          // Only clear drafts after the QA is durably saved; on failure/cancel the
          // draft (anchor / retell) survives so retrying cannot create an orphan page.
          setDraft((prev) => (prev && prev.thread === thread ? null : prev))
          setRetellDraft((prev) => (prev && prev.thread === thread ? null : prev))
          await refreshTopic()
          deps.refreshHome()
          if (!opts.fromCard && out?.qaId) setFocusQa(out.qaId)
          return true
        } catch (e) {
          cancelRequestedRef.current = false
          const code = e?.code || e?.message || ''
          const cancelled = code === 'cancelled'
          setPending(null)
          if (!cancelled) {
            setError(e?.message || t('common.jobFailed'))
            if (!opts.fromCard) setInput((prev) => prev || question)
          }
          showToast(cancelled ? t('common.cancelled') : (e?.message || t('common.jobFailed')))
          return false
        }
      }, [deps, topicId, retellFor, anchorFor, navigateTo, refreshTopic, showToast, t])

      // The sentence typed on the home page is the topic's first question: ask it
      // right away (the original vibe-learning opens /?ask= and answers it too).
      useEffect(() => {
        if (!initialAsk || !topic || initialAskRef.current) return
        initialAskRef.current = true
        const asked = arr(topic.qas).some((q) => !q.thread && !q.retell && !q.anchor && q.q === initialAsk)
        if (!asked) submitQuestion(initialAsk)
      }, [initialAsk, topic, submitQuestion])

      const stopPending = async () => {
        const jobId = pending?.jobId
        if (!jobId) { cancelRequestedRef.current = true; return }
        try { await deps.call('cancelJob', { jobId }) } catch { /* best effort */ }
      }

      const openFile = useCallback(async (name) => {
        try {
          const res = await deps.call('readFile', { topicId, name })
          setFileModal({ name: res.file.name, text: res.file.text })
        } catch (e) {
          showToast(e?.message || t('topic.fileOpenFailed'))
        }
      }, [deps, topicId, showToast, t])

      const setPageColor = async (value) => {
        if (!page) return
        const head = pageQAs(topic, page).find((q) => q.anchor || q.retell)
        if (!head) return
        try {
          await deps.call('updateQA', { topicId, qaId: head.id, patch: { color: value || null } })
          await refreshTopic()
        } catch (e) { showToast(e?.message || t('common.failed')) }
      }

      const deleteCurrentNote = async (thread) => {
        const pages = notePages(topic, thread)
        const ids = []
        for (const p of pages) for (const qa of pageQAs(topic, p)) ids.push(qa.id)
        try {
          await deps.call('deleteNote', { topicId, ids })
          const parent = parentFor(thread)
          navigateTo(parent === '~r' ? '' : parent)
          await refreshTopic()
          deps.refreshHome()
          showToast(t('toast.noteDeleted'))
        } catch (e) { showToast(e?.message || t('common.failed')) }
      }

      const currentQAs = topic ? pageQAs(topic, page) : []
      const currentRetell = retellFor(page)
      const currentAnchor = anchorFor(page)
      const currentHead = currentQAs.find((q) => q.anchor || q.retell) || null
      const isRetell = !!currentRetell

      const checkSelection = useCallback(() => {
        const info = selectionInfo()
        if (!info) { setToolbar(null); return }
        const [a, b] = trimRange(info.full, info.start, info.end)
        if (b <= a) { setToolbar(null); return }
        const qa = qaById(topic, info.qaId)
        if (!qa) { setToolbar(null); return }
        const marks = arr(info.in === 'q' ? qa.qmarks : qa.marks)
        let markIndex = -1
        let canMerge = false
        for (let i = 0; i < marks.length; i++) {
          const loc = locate(info.full, marks[i])
          if (loc && !(loc[1] <= a || loc[0] >= b)) {
            if (markIndex < 0) markIndex = i
            if (!(loc[0] === a && loc[1] === b)) canMerge = true
          }
        }
        const rect = info.rect
        setToolbar({
          info: { ...info, start: a, end: b, text: info.full.slice(a, b) },
          markIndex,
          canMerge,
          top: Math.max(8, rect.top - 44),
          left: Math.max(8, Math.min(window.innerWidth - 220, rect.left + rect.width / 2 - 80)),
        })
      }, [topic])

      const onMainMouseUp = (e) => {
        if (e.target.closest && e.target.closest('.vl-toolbar')) return
        window.setTimeout(() => {
          if (selectionInfo()) checkSelection()
          else {
            const markEl = e.target.closest && e.target.closest('.vl-hl')
            if (markEl) {
              const qaEl = markEl.closest('[data-qa-id]')
              const qa = qaEl && qaById(topic, qaEl.dataset.qaId)
              if (!qa) return
              const inQ = markEl.dataset.in === 'q'
              const marks = arr(inQ ? qa.qmarks : qa.marks)
              const index = Number(markEl.dataset.mark)
              const mark = marks[index]
              if (!mark) return
              const full = (inQ ? qaEl.querySelector('.vl-question') : qaEl.querySelector('.vl-answer'))?.textContent || ''
              const rect = markEl.getBoundingClientRect()
              setToolbar({
                info: { qaId: qa.id, in: inQ ? 'q' : 'a', start: mark.start, end: mark.end, full, text: mark.text },
                markIndex: index,
                top: Math.max(8, rect.top - 44),
                left: Math.max(8, Math.min(window.innerWidth - 220, rect.left + rect.width / 2 - 80)),
              })
            } else {
              setToolbar(null)
            }
          }
        }, 0)
      }

      const onMainClick = (e) => {
        if (e.target.closest && e.target.closest('.vl-toolbar')) return
        const cm = e.target.closest && e.target.closest('.vl-cm')
        if (cm && window.getSelection()?.isCollapsed) {
          setActiveNote(cm.dataset.thread)
          return
        }
        if (!window.getSelection()?.isCollapsed) return
        setToolbar(null)
      }

      const toolbarAction = async (action) => {
        const bar = toolbar
        setToolbar(null)
        window.getSelection()?.removeAllRanges()
        if (!bar) return
        const { info, markIndex } = bar
        const qa = qaById(topic, info.qaId)
        if (!qa) return
        if (action === 'note') {
          if (info.in !== 'a') return
          const thread = newId()
          setDraft({ thread, anchor: { qa: info.qaId, start: info.start, end: info.end, text: info.text } })
          setActiveNote(thread)
          return
        }
        const key = info.in === 'q' ? 'qmarks' : 'marks'
        if (action === 'unmark') {
          if (markIndex < 0) return
          const next = arr(qa[key]).filter((_, i) => i !== markIndex)
          try {
            await deps.call('updateQA', { topicId, qaId: qa.id, patch: { [key]: next } })
            await refreshTopic()
            showToast(t('toast.unmarked'))
          } catch (e) { showToast(e?.message || t('common.failed')) }
          return
        }
        if (action === 'mark') {
          const next = mergeMarks(arr(qa[key]), info.full, info.start, info.end).marks
          try {
            await deps.call('updateQA', { topicId, qaId: qa.id, patch: { [key]: next } })
            await refreshTopic()
            showToast(t('toast.marked'))
          } catch (e) { showToast(e?.message || t('common.failed')) }
        }
      }

      if (loading && !topic) {
        return h('div', { className: 'vl-home' }, h('p', { className: 'vl-muted' }, t('common.loading')))
      }
      if (!topic) {
        return h('div', { className: 'vl-home' },
          h('p', { className: 'vl-error' }, error || t('topic.noTopic')),
          h('button', { type: 'button', className: 'vl-btn', onClick: () => store.set({ route: { kind: 'home' } }) }, t('common.backHome')),
        )
      }

      const notesForPage = currentQAs.flatMap((qa) => notesOn(topic, qa.id))
      const railNotes = notesForPage.slice()
      if (draft && draft.anchor && currentQAs.some((qa) => qa.id === draft.anchor.qa) && !railNotes.some((n) => n.thread === draft.thread)) {
        railNotes.push({ thread: draft.thread, anchor: draft.anchor })
      }
      const tocKids = (thread) => {
        if (thread === '~r') return retellPages(topic)
        const out = []
        for (const qa of pageQAs(topic, thread)) {
          for (const n of notesOn(topic, qa.id)) if (!out.includes(n.thread)) out.push(n.thread)
        }
        return out
      }
      const tocItem = (thread, isGroup = false) => {
        const kids = tocKids(thread)
        const label = thread === '' ? topic.title : thread === '~r' ? t('topic.retellGroup') : labelFor(thread)
        const head = thread ? pageQAs(topic, thread).find((q) => q.anchor || q.retell) : null
        const color = head?.color ? PALETTE.find((p) => p.key === head.color)?.color : ''
        return h('li', { key: thread || 'root' },
          thread === '~r'
            ? h('div', { className: 'vl-toc-item root', style: { cursor: 'default' } }, label)
            : h('button', {
                type: 'button',
                className: cls('vl-toc-item', !thread && 'root', page === thread && 'now'),
                onClick: () => navigateTo(thread),
                title: label,
              }, h('span', null, short(label, 28)), color ? h('span', { className: 'vl-toc-dot', style: { background: color } }) : null),
          kids.length ? h('ul', null, kids.map((k) => tocItem(k))) : null,
        )
      }

      const rootStarters = !page && !currentQAs.length && !pending ? arr(topic.starters).filter(Boolean) : []
      const pageTitle = !page ? topic.title : isRetell ? t('topic.retellOf', { q: short(qaById(topic, currentRetell.qa)?.q || '', 60) }) : (currentAnchor ? short(currentAnchor.text, 80) : labelFor(page))
      const placeholder = isRetell ? t('topic.placeholderRetell') : t('topic.placeholder')
      const composerDisabled = !!pending || page === '~r'
      const pendingHere = pending && (pending.thread || '') === page

      return h('div', { className: 'vl-shell' },
        h('div', { className: 'vl-topic-header' },
          h('div', { className: 'vl-topic-topbar' },
            h('button', { type: 'button', className: 'vl-btn ghost', onClick: () => store.set({ route: { kind: 'home' } }) }, '← ' + t('nav')),
            h('button', { type: 'button', className: 'vl-topic-title', onClick: () => navigateTo('') }, topic.title),
            h('div', { className: 'vl-topic-actions' },
              h('button', { type: 'button', className: 'vl-btn small', onClick: () => setMapOpen(true) }, t('topic.map')),
              h('button', { type: 'button', className: 'vl-btn small', onClick: () => setFilesOpen((v) => !v) }, t('topic.files')),
              h('button', { type: 'button', className: 'vl-btn small', onClick: () => setSettingsOpen((v) => !v) }, t('topic.settings')),
            ),
          ),
          filesOpen ? h('div', { className: 'vl-topic-panel' }, h(FilesPanel, { open: true, topic, t, deps, onOpenFile: openFile })) : null,
          settingsOpen ? h('div', { className: 'vl-topic-panel' }, h(SettingsPanel, { topic, t, deps, onRefresh: refreshTopic, onToast: showToast })) : null,
        ),
        topic.preparing ? h('div', { className: 'vl-banner' }, t('topic.jobPreparing') + '…') : null,
        topic.prepError ? h('div', { className: 'vl-banner error' }, t('topic.prepFailed') + topic.prepError) : null,
        error ? h('div', { className: 'vl-banner error' }, error) : null,
        h('div', { className: 'vl-topic-grid' },
          h('nav', { className: 'vl-toc', 'aria-label': t('topic.toc') },
            h('p', { className: 'vl-toc-title' }, t('topic.toc')),
            h('ul', { className: 'vl-toc-list' },
              tocItem(''),
              retellPages(topic).length ? tocItem('~r', true) : null,
            ),
          ),
          h('main', { className: 'vl-main', ref: mainRef, onMouseUp: onMainMouseUp, onKeyUp: (e) => { if (e.shiftKey) checkSelection() }, onClick: onMainClick },
            h('div', { className: 'vl-main-box' },
              page ? h('div', { className: 'vl-page-head' },
                isRetell
                  ? h(Fragment, null,
                      h('h1', null, pageTitle),
                      h('p', { className: 'vl-small vl-muted' },
                        qaById(topic, currentRetell.qa)
                          ? h('button', { type: 'button', className: 'vl-btn small', onClick: () => { const src = qaById(topic, currentRetell.qa); navigateTo(src.thread || '', src.id) } }, t('topic.retellSource'))
                          : t('topic.noSource'),
                      ),
                    )
                  : h(Fragment, null,
                      h('div', { className: 'vl-page-quote' }, currentAnchor?.text || ''),
                      h('p', { className: 'vl-small vl-muted vl-wrap' },
                        (() => {
                          const src = currentAnchor && qaById(topic, currentAnchor.qa)
                          return src ? h('button', { type: 'button', className: 'vl-btn small', onClick: () => navigateTo(src.thread || '', src.id) }, t('topic.relatedTo', { q: short(src.q, 40) })) : null
                        })(),
                        currentHead ? h(ColorSelect, { key: page, value: currentHead.color || '', onChange: setPageColor, t }) : null,
                        currentHead ? h('button', {
                          type: 'button', className: 'vl-btn small danger',
                          onClick: () => {
                            if (noteDelArm === page) {
                              setNoteDelArm('')
                              window.clearTimeout(noteDelTimer.current)
                              deleteCurrentNote(page)
                            } else {
                              setNoteDelArm(page)
                              window.clearTimeout(noteDelTimer.current)
                              noteDelTimer.current = window.setTimeout(() => setNoteDelArm(''), 5000)
                            }
                          },
                        }, noteDelArm === page ? t('common.confirmDelete') : t('common.delete')) : null,
                      ),
                    ),
              ) : null,
              !page && !currentQAs.length && !pendingHere ? h('div', { className: 'vl-empty' },
                h('h1', null, topic.title),
                topic.scope ? h('p', null, topic.scope) : null,
                rootStarters.length ? h('div', { className: 'vl-starter-list' }, rootStarters.map((starter, i) => h('button', { key: i, type: 'button', className: 'vl-starter', onClick: () => { setInput(starter); composerRef.current?.focus() } }, starter))) : null,
              ) : null,
              currentQAs.map((qa) => h(QAArticle, {
                key: qa.id,
                qa,
                topic,
                t,
                deps: {
                  ...deps,
                  openRetell,
                },
                activeNote,
                isRetellPage: isRetell,
                focus: focusQa === qa.id,
                focusMark: focusQa === qa.id ? focusMark : null,
                focusToken: focusSeq,
                draftAnchor: draft && draft.anchor && draft.anchor.qa === qa.id ? draft : null,
                onRefresh: refreshTopic,
                onToast: showToast,
                onOpenFile: openFile,
              })),
              pendingHere ? h('article', { className: 'vl-qa vl-pending' },
                h('div', { className: 'vl-question' }, pending.question),
                h('div', { className: 'vl-answer' },
                  h(Blocks, { blocks: partialBlocks(pending.text || ''), onOpenFile: openFile }),
                  h('p', { className: 'vl-status' }, t('topic.job' + (pending.statusKey === 'writing' ? 'Writing' : pending.statusKey === 'researching' ? 'Researching' : 'Thinking')) + '…'),
                ),
              ) : null,
              h('div', { className: 'vl-composer' },
                h('textarea', {
                  ref: composerRef,
                  rows: 1,
                  value: input,
                  placeholder,
                  disabled: composerDisabled,
                  onChange: (e) => setInput(e.target.value),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      submitQuestion(input)
                    }
                  },
                }),
                pending ? h('button', { type: 'button', className: 'vl-btn', onClick: stopPending }, t('common.stop'))
                  : h('button', { type: 'button', className: 'vl-round-send', disabled: composerDisabled || !input.trim(), 'aria-label': t('common.send'), onClick: () => submitQuestion(input) }, '↑'),
              ),
            ),
          ),
          h('aside', { className: 'vl-rail', ref: railRef, 'aria-label': t('topic.rail') },
            railNotes.map((note) => {
              const isDraftNote = !!(draft && draft.thread === note.thread)
              const qas = pageQAs(topic, note.thread)
              return h(NoteCard, {
                key: note.thread,
                note,
                qas,
                pending: pending && pending.thread === note.thread ? pending : null,
                active: activeNote === note.thread || isDraftNote,
                isDraft: isDraftNote,
                t,
                onOpen: () => navigateTo(note.thread),
                onActivate: () => setActiveNote(note.thread),
                onDelete: () => deleteCurrentNote(note.thread),
                onAsk: (text) => submitQuestion(text, {
                  thread: note.thread,
                  ...(qas.length ? {} : { anchor: note.anchor }),
                  card: true,
                  fromCard: true,
                }),
                onCancel: () => { setDraft(null); setActiveNote(null) },
                onOpenFile: openFile,
              })
            }),
          ),
        ),
        h(MapModal, { open: mapOpen, topic, t, currentPage: page, onClose: () => setMapOpen(false), onNavigate: (thread, qa, mark) => { setMapOpen(false); navigateTo(thread, qa || '', mark || null) } }),
        toolbar ? h('div', { className: 'vl-toolbar', style: { top: toolbar.top, left: toolbar.left }, onMouseDown: (e) => e.preventDefault() },
          toolbar.info.in === 'a' ? h('button', { type: 'button', onClick: () => toolbarAction('note') }, t('topic.newNote')) : null,
          toolbar.markIndex >= 0 ? h('button', { type: 'button', onClick: () => toolbarAction('unmark') }, t('topic.unmark')) : null,
          toolbar.markIndex < 0 || toolbar.canMerge ? h('button', { type: 'button', onClick: () => toolbarAction('mark') }, t('topic.mark')) : null,
        ) : null,
        fileModal ? h('div', { className: 'vl-modal-mask', onClick: () => setFileModal(null) },
          h('div', { className: 'vl-modal', onClick: (e) => e.stopPropagation() },
            h('div', { className: 'vl-modal-head' },
              h('h2', null, fileModal.name),
              h('button', { type: 'button', className: 'vl-btn small', onClick: () => setFileModal(null) }, t('common.close')),
            ),
            /\.(md|markdown)$/i.test(fileModal.name)
              ? h('div', { className: 'vl-md' }, renderMarkdown(fileModal.text, 'file'))
              : h('pre', { className: 'vl-code-block' }, fileModal.text),
          ),
        ) : null,
        toast ? h('div', { className: 'vl-toast', role: 'status' }, toast) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* review                                                              */
    /* ------------------------------------------------------------------ */

    function ReviewView({ deps, t, store }) {
      const [data, setData] = useState(null)
      const [pausedData, setPausedData] = useState(null)
      const [showPaused, setShowPaused] = useState(false)
      const [index, setIndex] = useState(0)
      const [revealed, setRevealed] = useState(false)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [ratingBusy, setRatingBusy] = useState(false)
      const [done, setDone] = useState(false)
      const [fileModal, setFileModal] = useState(null)
      const loadSeq = useRef(0)

      const load = useCallback(async () => {
        const seq = ++loadSeq.current
        setLoading(true)
        setError('')
        setDone(false)
        setIndex(0)
        setRevealed(false)
        try {
          const [res, paused] = await Promise.all([
            deps.call('listDue', { limit: 5 }),
            deps.call('listDue', { limit: 50, paused: true }).catch(() => null),
          ])
          if (seq !== loadSeq.current) return
          setData(res)
          if (paused) setPausedData(paused)
        } catch (e) {
          if (seq !== loadSeq.current) return
          setError(e?.message || t('review.loadFailed'))
        } finally {
          if (seq === loadSeq.current) setLoading(false)
        }
      }, [deps, t])

      useEffect(() => { load() }, [load])

      useEffect(() => {
        if (!fileModal) return
        const onKey = (e) => { if (e.key === 'Escape') setFileModal(null) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [fileModal])

      const items = arr(data?.items)
      const item = items[index] || null
      const answerQA = item?.kind === 'answer' ? data?.qas?.[item.qaId] : null
      const pausedItems = arr(pausedData?.items)
      const pausedCount = pausedData?.pausedCount ?? pausedItems.length

      const rate = async (rating) => {
        if (!item || ratingBusy) return
        setRatingBusy(true)
        try {
          // expectedDueAt makes rating idempotent: a duplicate click or a retried
          // request for an item already advanced will not schedule it twice.
          await deps.call('rateReview', { itemId: item.id, rating, expectedDueAt: item.dueAt })
          deps.refreshHome()
          if (index + 1 < items.length) {
            setIndex(index + 1)
            setRevealed(false)
          } else {
            setDone(true)
            await load()
            setDone(true)
          }
        } catch (e) {
          setError(e?.message || t('common.failed'))
        }
        setRatingBusy(false)
      }

      const pauseCurrent = async () => {
        if (!item || ratingBusy) return
        setRatingBusy(true)
        setError('')
        try {
          await deps.call('setReviewActive', { itemId: item.id, active: false })
          deps.refreshHome()
          await load()
        } catch (e) {
          setError(e?.message || t('common.failed'))
        }
        setRatingBusy(false)
      }

      const resumeItem = async (itemId) => {
        if (ratingBusy) return
        setRatingBusy(true)
        setError('')
        try {
          await deps.call('setReviewActive', { itemId, active: true })
          deps.refreshHome()
          await load()
        } catch (e) {
          setError(e?.message || t('common.failed'))
        }
        setRatingBusy(false)
      }

      const openFile = async (name) => {
        if (!item) return
        try {
          const res = await deps.call('readFile', { topicId: item.topicId, name })
          setFileModal({ name: res.file.name, text: res.file.text })
        } catch (e) {
          setError(e?.message || t('topic.fileOpenFailed'))
        }
      }

      if (loading && !data) return h('div', { className: 'vl-review-page' }, h('p', { className: 'vl-muted' }, t('common.loading')))

      return h('div', { className: 'vl-review-page' },
        h('div', { className: 'vl-topic-topbar' },
          h('button', { type: 'button', className: 'vl-btn ghost', onClick: () => store.set({ route: { kind: 'home' } }) }, '← ' + t('nav')),
          h('div', { className: 'vl-topic-title' }, t('review.title')),
          h('button', { type: 'button', className: 'vl-btn small', onClick: () => { setShowPaused((v) => !v); setRevealed(false) } },
            showPaused ? t('review.hidePaused') : t('review.showPaused') + (pausedCount ? ' (' + pausedCount + ')' : '')),
          h('button', { type: 'button', className: 'vl-btn small', disabled: loading || ratingBusy, onClick: load }, t('common.retry')),
        ),
        error ? h('div', { className: 'vl-banner error' }, error) : null,
        loading ? h('p', { className: 'vl-status' }, t('common.loading')) : null,
        showPaused ? h('div', { className: 'vl-review-card' },
          pausedItems.length
            ? h(Fragment, null,
                h('p', { className: 'vl-small vl-muted' }, t('review.pausedHint')),
                pausedItems.map((p) => h('div', { key: p.id, className: 'vl-row', style: { padding: '8px 0', borderBottom: '1px solid var(--vl-border)' } },
                  h('span', { className: 'vl-grow' }, p.prompt),
                  h('button', { type: 'button', className: 'vl-btn small', disabled: ratingBusy, onClick: () => resumeItem(p.id) }, t('review.resume')),
                )),
              )
            : h('p', { className: 'vl-md-p' }, t('review.noPaused')),
        ) : null,
        !showPaused && done && !items.length ? h('div', { className: 'vl-review-card' },
          h('p', { className: 'vl-md-p' }, t('review.done')),
          h('p', { className: 'vl-small vl-muted' }, t('review.nothingDue')),
          h('button', { type: 'button', className: 'vl-btn primary', onClick: () => store.set({ route: { kind: 'home' } }) }, t('review.back')),
        ) : null,
        !showPaused && done && items.length ? h('div', { className: 'vl-review-card' },
          h('p', { className: 'vl-md-p' }, t('review.done')),
          h('button', { type: 'button', className: 'vl-btn primary', onClick: load }, t('review.nextBatch')),
        ) : null,
        !showPaused && !done && !item ? h('div', { className: 'vl-review-card' },
          h('p', { className: 'vl-md-p' }, t('review.nothingDue')),
          h('button', { type: 'button', className: 'vl-btn primary', onClick: () => store.set({ route: { kind: 'home' } }) }, t('review.back')),
        ) : null,
        !showPaused && !done && item ? h('div', { className: 'vl-review-card' },
          h('div', { className: 'vl-row' },
            h('span', { className: 'vl-small vl-muted vl-grow' }, t('review.source', { title: item.topicTitle })),
            h('span', { className: 'vl-small vl-muted' }, t('review.progress', { n: index + 1 })),
          ),
          h('div', { className: 'vl-review-q' }, item.prompt),
          !revealed ? h('div', null,
            item.kind === 'question' && arr(item.choices).length
              ? h('ul', { className: 'vl-review-choices' }, arr(item.choices).map((c) => h('li', { key: c.id }, c.text)))
              : null,
            h('p', { className: 'vl-small vl-muted' }, t('review.answerHint')),
            h('button', { type: 'button', className: 'vl-btn primary', onClick: () => setRevealed(true) }, t('review.showAnswer')),
          ) : h('div', null,
            h('div', { className: 'vl-review-answer' },
              item.kind === 'answer' && answerQA
                ? h(Blocks, { blocks: answerQA.blocks, onOpenFile: openFile })
                : item.kind === 'question'
                  ? h(Fragment, null,
                      h('div', { className: 'vl-small vl-muted' }, t('topic.modelAnswer')),
                      h('div', { className: 'vl-md' }, item.choices?.length
                        ? renderMarkdown(arr(item.choices).find((c) => c.id === item.answer)?.text || item.answer || '', 'review')
                        : renderMarkdown(item.answer || '', 'review')),
                      item.explanation ? h('p', { className: 'vl-small vl-muted' }, item.explanation) : null,
                    )
                  : null,
            ),
            h('div', { className: 'vl-review-rating' },
              h('button', { type: 'button', className: 'vl-btn', disabled: ratingBusy, onClick: () => rate('again') }, t('review.again')),
              h('button', { type: 'button', className: 'vl-btn', disabled: ratingBusy, onClick: () => rate('hard') }, t('review.hard')),
              h('button', { type: 'button', className: 'vl-btn primary', disabled: ratingBusy, onClick: () => rate('good') }, t('review.good')),
            ),
          ),
          h('div', { className: 'vl-row', style: { marginTop: 12 } },
            h('span', { className: 'vl-grow' }),
            h('button', { type: 'button', className: 'vl-btn small ghost', disabled: ratingBusy, onClick: pauseCurrent }, t('review.pause')),
          ),
        ) : null,
        fileModal ? h('div', { className: 'vl-modal-mask', onClick: () => setFileModal(null) },
          h('div', { className: 'vl-modal', onClick: (e) => e.stopPropagation() },
            h('div', { className: 'vl-modal-head' },
              h('h2', null, fileModal.name),
              h('button', { type: 'button', className: 'vl-btn small', onClick: () => setFileModal(null) }, t('common.close')),
            ),
            /\.(md|markdown)$/i.test(fileModal.name)
              ? h('div', { className: 'vl-md' }, renderMarkdown(fileModal.text, 'rfile'))
              : h('pre', { className: 'vl-code-block' }, fileModal.text),
          ),
        ) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* shell and plugin registration                                       */
    /* ------------------------------------------------------------------ */

    function useUiStore(store) {
      return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    }

    function SidebarIcon({ size = 16 }) {
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v15.5H7A2.5 2.5 0 0 0 4.5 21z' }),
        h('path', { d: 'M4.5 5.5v13.8' }),
        h('path', { d: 'M8.5 7.5h7M8.5 11h7M8.5 14.5h4.5' }),
      )
    }

    function SidebarDot({ wide, t: slotT }) {
      const snap = useUiStore(window.__vlStore)
      if (!snap.dueCount) return null
      return h('span', { className: 'vl-sidebar-dot', title: slotT ? slotT('sidebar.dot') : undefined, 'aria-label': slotT ? slotT('sidebar.dot') : undefined })
    }

    function MainPanel({ t: slotT, deps, store }) {
      const snap = useUiStore(store)
      const t = typeof slotT === 'function' ? slotT : (key) => key
      const route = snap.route || { kind: 'home' }
      let content
      if (route.kind === 'topic') {
        content = h(TopicView, {
          key: route.topicId,
          topicId: route.topicId,
          initialPage: route.page || '',
          initialFocus: route.focusQa || '',
          initialAsk: route.ask || '',
          deps,
          t,
          store,
        })
      } else if (route.kind === 'review') content = h(ReviewView, { deps, t, store })
      else content = h(HomeView, { deps, t, snap, store })
      return h('div', { className: 'vl-root' },
        h(VlErrorBoundary, { key: (route.kind || 'home') + ':' + (route.topicId || ''), t }, content),
      )
    }

    function createUiStore() {
      let state = {
        route: { kind: 'home' },
        homeData: null,
        dueCount: 0,
        lastOpenSeq: 0,
      }
      const listeners = new Set()
      return {
        getSnapshot: () => state,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        set: (patch) => {
          state = { ...state, ...patch }
          for (const fn of [...listeners]) fn()
        },
      }
    }

    async function apply(ctx) {
      const t = ctx.locale.bind(NS)
      tr = t
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vibe-learning: dictionaries')
      ctx.effect(() => installStyles(), 'vibe-learning: styles')

      const store = createUiStore()
      window.__vlStore = store
      const unmountRemote = await ctx.remote.$mount(createClientRemoteContribution())
      const ui = ctx.inject([`remote.${REMOTE_NAMESPACE}`, 'remote.models', 'slots', 'locale', 'layout'], (child) => {
        const api = () => child.remote[REMOTE_NAMESPACE]
        const modelsApi = () => child.remote.models
        const call = async (method, input = {}) => {
          const fn = api()?.[method]
          if (typeof fn !== 'function') throw new Error('Learning service is not ready')
          return unwrap(await fn(input))
        }
        const topicListeners = new Set()
        const subscribeTopic = (fn) => {
          topicListeners.add(fn)
          return () => { topicListeners.delete(fn) }
        }
        const notifyTopic = (topicId) => {
          for (const fn of [...topicListeners]) {
            try { fn(topicId || '') } catch { /* ignore listener errors */ }
          }
        }
        let refreshing = false
        let refreshQueued = false
        const refreshHome = async () => {
          if (refreshing) { refreshQueued = true; return }
          refreshing = true
          try {
            const data = await call('home')
            const pending = data?.pendingOpen
            const current = store.getSnapshot()
            const patch = { homeData: data, dueCount: data?.dueCount ?? 0 }
            if (pending && pending.seq && pending.seq !== current.lastOpenSeq) {
              patch.lastOpenSeq = pending.seq
              patch.route = pending.topicId
                ? { kind: 'topic', topicId: pending.topicId, page: '', focusQa: '', ask: pending.ask || '' }
                : { kind: 'home' }
              try { child.layout?.selectPanel?.('vibe-learning') } catch { /* panel not registered yet */ }
              // Consume once on the Host so a later page refresh does not reopen the old topic.
              try { await call('consumeOpen', { seq: pending.seq }) } catch { /* older host without consumeOpen */ }
            }
            store.set(patch)
          } catch {
            /* keep the previous snapshot while the host is temporarily unavailable */
          } finally {
            refreshing = false
            if (refreshQueued) {
              refreshQueued = false
              refreshHome()
            }
          }
        }
        const ws = child.get?.('uiWorkspace')
        const pickDirectory = ws && typeof ws.pickDirectory === 'function' ? () => ws.pickDirectory() : undefined
        const hasChangeStream = typeof api()?.watchChanges === 'function'
        const deps = {
          api,
          modelsApi,
          call,
          refreshHome,
          pickDirectory,
          subscribeTopic,
          hasChangeStream,
        }
        const offPanel = child.slots.inject('main', () => child.slots.register({
          name: 'main',
          key: 'vibe-learning',
          locale: NS,
        }, (props) => h(MainPanel, { ...props, deps, store, t: props.t || t })))
        const offRow = child.slots.inject('sidebar.panellist', () => child.slots.register({
          name: 'sidebar.panellist',
          id: 'vibe-learning',
          order: 2,
          label: () => t('nav'),
          locale: NS,
        }, SidebarIcon))
        const offTrail = child.slots.inject('sidebar.panellist.trailing', () => child.slots.register({
          name: 'sidebar.panellist.trailing',
          id: 'vibe-learning',
          order: 2,
          locale: NS,
        }, SidebarDot))
        refreshHome()
        let alive = true
        let changeHandle = null
        let fallbackTimer = 0
        if (hasChangeStream) {
          // Invalidation push stream (Typert mode:'stream'): the Host emits tiny
          // { scope, topicId, seq } tokens after every mutation; the client re-reads
          // via home()/getTopic(). Disconnecting the stream never cancels a job.
          ;(async () => {
            let since = null
            let failures = 0
            while (alive) {
              try {
                changeHandle = api().watchChanges(since == null ? {} : { since })
                for await (const frame of changeHandle) {
                  if (!alive) { try { changeHandle?.dispose?.() } catch { /* ignore */ } break }
                  if (!frame || typeof frame !== 'object') continue
                  if (frame.type === 'hello') {
                    failures = 0
                    if (changeFrameNeedsTopicRefresh(frame)) {
                      since = nextChangeCursor(since, frame)
                      refreshHome()
                      notifyTopic('')
                    }
                  } else if (frame.type === 'change') {
                    since = nextChangeCursor(since, frame)
                    if (frame.scope === 'home') refreshHome()
                    notifyTopic(frame.topicId || '')
                  }
                }
              } catch {
                // carrier lost or host restarted: back off and reconnect from `since`
              }
              if (!alive) break
              failures++
              if (failures >= 3) {
                try { await refreshHome() } catch { /* ignore */ }
                notifyTopic('')
              }
              await sleep(Math.min(8000, 800 * failures))
            }
          })().catch(() => { /* stream loop ended */ })
        } else {
          // Older host without stream support: keep the original 2.5s polling.
          fallbackTimer = window.setInterval(() => { refreshHome() }, FALLBACK_HOME_POLL_MS)
        }
        return () => {
          alive = false
          if (fallbackTimer) window.clearInterval(fallbackTimer)
          try { changeHandle?.dispose?.() } catch { /* ignore */ }
          topicListeners.clear()
          offTrail()
          offRow()
          offPanel()
          if (window.__vlStore === store) {
            try { delete window.__vlStore } catch { window.__vlStore = undefined }
          }
        }
      })
      try {
        await ui
      } catch (error) {
        await ui.dispose()
        await unmountRemote()
        if (window.__vlStore === store) {
          try { delete window.__vlStore } catch { window.__vlStore = undefined }
        }
        throw error
      }
      return async () => {
        await ui.dispose()
        await unmountRemote()
      }
    }

    const inject = ['slots', 'locale', 'remote', 'layout']
    return { apply, inject, name: 'dsh-vibe-learning' }
  },
})
