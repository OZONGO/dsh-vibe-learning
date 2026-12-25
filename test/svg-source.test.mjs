import test from 'node:test'
import assert from 'node:assert/strict'
import { svgWithNamespace, dedupeSvgAttrs, repairSvgSource, sanitizeSvgStyle } from '../src/shared/svg-source.js'

const NS = 'http://www.w3.org/2000/svg'

test('svgWithNamespace declares the SVG namespace when the model omitted it', () => {
  const source = '<svg viewBox="0 0 720 300"><circle cx="5" cy="5" r="4"/></svg>'
  const out = svgWithNamespace(source)
  assert.ok(out.startsWith(`<svg xmlns="${NS}" viewBox="0 0 720 300">`))
  assert.ok(out.includes('<circle cx="5" cy="5" r="4"/>'))
  assert.equal(svgWithNamespace(out), out, 'an existing default xmlns is left alone')
})

test('svgWithNamespace keeps an existing xmlns and fills only a missing default one', () => {
  const withNs = `<svg xmlns="${NS}" viewBox="0 0 10 10"><circle/></svg>`
  assert.equal(svgWithNamespace(withNs), withNs)
  const xlinkOnly = '<svg xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><use xlink:href="#a"/></svg>'
  const out = svgWithNamespace(xlinkOnly)
  assert.ok(out.startsWith(`<svg xmlns="${NS}" xmlns:xlink=`))
})

test('svgWithNamespace scans the root tag respecting quoted > in attributes', () => {
  const source = '<svg data-note="a > b" viewBox="0 0 10 10"><circle/></svg>'
  const out = svgWithNamespace(source)
  assert.ok(out.includes(`xmlns="${NS}"`))
  assert.ok(out.includes('data-note="a > b"'))
  assert.ok(out.endsWith('</svg>'))
})

test('repairSvgSource drops a repeated attribute (first wins) instead of failing XML', () => {
  const source = '<svg viewBox="0 0 600 320"><g data-step="2-2" data-step="2"><rect x="1" y="2"/></g></svg>'
  const out = repairSvgSource(source)
  assert.equal(out.match(/data-step=/g)?.length, 1)
  assert.ok(out.includes('data-step="2-2"'))
  assert.ok(out.includes('<rect x="1" y="2"/>'))
})

test('repairSvgSource still escapes bare entities and folds stray style quotes', () => {
  const source = '<svg viewBox="0 0 10 10"><text>a & b &nbsp;</text><rect style="fill:var(--accent);stroke="var(--ink)" /></svg>'
  const out = repairSvgSource(source)
  assert.ok(out.includes('a &amp; b &amp;nbsp;'))
  assert.ok(out.includes('style="fill:var(--accent);stroke:var(--ink)"'))
})

test('dedupeSvgAttrs leaves comments, CDATA and quoted values untouched', () => {
  const source = '<!-- <g a="1" a="2"> --><svg viewBox="0 0 10 10"><text><![CDATA[a < b]]></text><g data-x="a b" data-x="c"/></svg>'
  const out = dedupeSvgAttrs(source)
  assert.ok(out.includes('<!-- <g a="1" a="2"> -->'))
  assert.ok(out.includes('<![CDATA[a < b]]>'))
  assert.equal(out.match(/data-x=/g)?.length, 1)
  assert.ok(out.includes('data-x="a b"'))
})

test('dedupeSvgAttrs and svgWithNamespace keep XML attribute names case-sensitive', () => {
  const source = '<svg viewbox="0 0 10 10" viewBox="0 0 720 400"></svg>'
  const deduped = dedupeSvgAttrs(source)
  assert.ok(deduped.includes('viewbox="0 0 10 10"'))
  assert.ok(deduped.includes('viewBox="0 0 720 400"'))
  const upperNs = '<svg XMLNS="http://example.com/not-svg" viewBox="0 0 10 10"></svg>'
  const fixed = svgWithNamespace(upperNs)
  assert.ok(fixed.includes(`xmlns="${NS}"`))
})

test('repairSvgSource quotes unquoted attributes and sanitizeSvgStyle strips page-overlay / external CSS', () => {
  const repaired = repairSvgSource('<svg viewBox="0 0 10 10"><path fill=red d="M0 0"/></svg>')
  assert.ok(repaired.includes('fill="red"'))
  assert.ok(repaired.includes('d="M0 0"'))
  const selfClosing = repairSvgSource('<svg viewBox="0 0 10 10"><path fill=red/></svg>')
  assert.ok(selfClosing.includes('<path fill="red"/>'), selfClosing)
  assert.equal(sanitizeSvgStyle('fill:var(--accent);stroke:var(--ink)'), 'fill:var(--accent);stroke:var(--ink)')
  const cleaned = sanitizeSvgStyle('position:fixed;inset:0;z-index:99999;background:#fff;fill:red;background-image:image-set("https://evil/x.png" 1x)')
  assert.equal(cleaned, 'fill:red')
})
