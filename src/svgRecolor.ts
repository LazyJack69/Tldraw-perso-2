import {
	AssetRecordType,
	type Editor,
	type JsonObject,
	type TLAssetId,
	type TLImageAsset,
	type TLImageShape,
	type TLShape,
	createShapeId,
} from 'tldraw'
import type { LineCap, LineJoin } from './vectorPath'

export interface SvgRecolorOptions {
	stroke?: string
	strokeEnabled?: boolean
	strokeOpacity?: number
	strokeWidth?: number
	strokeLinecap?: LineCap
	strokeLinejoin?: LineJoin
	fill?: string
	fillEnabled?: boolean
	fillOpacity?: number
	/** When true and fillEnabled is true, also fill shapes that originally had fill="none" / "transparent" */
	fillNoneShapes?: boolean
	/** Per-color overrides keyed by `${kind}:${originalHex}` (e.g. "fill:#FF5733") -> new `#RRGGBB` */
	colorOverrides?: Record<string, string>
	/** Per-element overrides keyed by `${elementIndex}:${kind}` (e.g. "2:fill") -> new `#RRGGBB` or `'none'` */
	elementOverrides?: Record<string, string>
	/** Per-element style overrides keyed by `${elementIndex}` -> `{ opacity?, strokeWidth? }` */
	elementProps?: Record<string, { opacity?: number; strokeWidth?: number }>
}

export type SvgPaintKind = 'fill' | 'stroke' | 'stop'

export interface SvgColorPart {
	/** Deterministic key: e.g. "fill:#FF5733" or "el:2:fill" */
	id: string
	kind: SvgPaintKind
	/** Original normalized `#RRGGBB` hex from the un-recolored SVG, or `'none'` when originally unfilled/no stroke */
	originalColor: string
	/** Current displayed `#RRGGBB` hex after applying overrides */
	currentColor: string
	/** Friendly human label for the properties panel */
	label: string
	/** Number of shapes/stops sharing this color part */
	count: number
	/** Document-order indices of elements belonging to this part */
	elementIndices: number[]
	/** True when this part has been modified from its original color/enabled state */
	modified: boolean
	/** Whether this paint part is currently enabled/visible (false for `fill="none"` / disabled parts) */
	enabled?: boolean
	/** True when the original SVG element had `none` / `transparent` (or no paint) for this channel */
	originallyNone?: boolean
	/** True when the UI should display an independent enable/disable toggle for this part */
	toggleable?: boolean
	/** Original SVG tag name (e.g. path, circle, rect, polygon, polyline, line, ellipse) */
	tagName?: string
	/** Ancestor <g> hierarchy label (e.g. "#layer1 > .icon") */
	groupPath?: string
	/** Effective element stroke-width (px / user units) */
	strokeWidth?: number
	/** Effective element opacity (0..1) */
	opacity?: number
	/** True when this element was expanded from a `<use href="#...">` reference */
	viaUse?: boolean
	/** True when this element was expanded from an embedded `<image href="data:image/svg+xml;...">` */
	viaImage?: boolean
	/** True for closed geometric shapes or paths ending with Z/z */
	isClosed?: boolean
}

export interface ExtractedSvgParts {
	byColor: SvgColorPart[]
	byElement: SvgColorPart[]
}

export interface SvgPaintInfo {
	hasFill: boolean
	hasStroke: boolean
	detectedFill: string | null
	detectedStroke: string | null
	detectedStrokeWidth: number | null
}

const HEX_COLOR_RE = /^#([0-9a-f]{3,8})$/i
const NON_PAINT_VALUES = new Set(['none', 'transparent', 'inherit', 'initial', 'unset', 'revert'])
const FILLABLE_TAGS = new Set([
	'path',
	'rect',
	'circle',
	'ellipse',
	'polygon',
	'polyline',
	'text',
	'tspan',
	'textpath',
])
const STROKABLE_TAGS = new Set([
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polygon',
	'polyline',
	'text',
	'tspan',
	'textpath',
])
const PAINT_TAGS = new Set([
	'svg',
	'g',
	'a',
	'symbol',
	'use',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polygon',
	'polyline',
	'text',
	'tspan',
	'textpath',
	'stop',
])

const SVG_NS = 'http://www.w3.org/2000/svg'

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1)
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Ensure an `<svg>` markup string declares the SVG XML namespace so DOMParser
 * parses it as SVG elements rather than generic XML/null-namespace elements.
 */
export function ensureSvgXmlns(svgText: string): string {
	const trimmed = svgText.trim()
	if (!trimmed) return trimmed
	return trimmed.replace(/<svg\b([^>]*)>/i, (full, attrs: string) => {
		if (/\bxmlns\s*=/i.test(attrs)) return full
		return `<svg xmlns="${SVG_NS}"${attrs}>`
	})
}

/**
 * Remove potentially unsafe nodes and event handlers from an SVG DOM root.
 */
export function sanitizeSvgElement(root: Element) {
	root.querySelectorAll('script, foreignObject, foreignobject, iframe, object, embed').forEach((n) => n.remove())
	for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
		for (const attr of Array.from(el.attributes)) {
			const name = attr.name.toLowerCase()
			const isScriptLink =
				(name === 'href' || name === 'xlink:href') && /^\s*javascript:/i.test(attr.value)
			if (name.startsWith('on') || isScriptLink) {
				el.removeAttribute(attr.name)
			}
		}
	}
}

const USE_SKIP_ATTRS = new Set(['href', 'xlink:href', 'x', 'y', 'width', 'height', 'id'])
const XLINK_NS = 'http://www.w3.org/1999/xlink'

function getHrefAttr(el: Element): string {
	return (
		el.getAttribute('href') ??
		el.getAttribute('xlink:href') ??
		el.getAttributeNS(XLINK_NS, 'href') ??
		''
	).trim()
}

function getLocalUseTarget(root: Element, refId: string): Element | null {
	if (!refId) return null
	for (const el of Array.from(root.querySelectorAll('[id]'))) {
		if (el.getAttribute('id') === refId) return el
	}
	return null
}

/**
 * Scope internal IDs and simple `<style>` rules inside an embedded SVG fragment
 * so inlining multiple tldraw `<image href="data:image/svg+xml,...">` layers into
 * one document never causes `.cls-1` or `url(#clip0)` collisions.
 */
function scopeEmbeddedSvgIdsAndStyles(innerRoot: Element, prefix: string) {
	// 1. Inline simple CSS rules from inner <style> blocks first so classes never collide
	for (const styleEl of Array.from(innerRoot.querySelectorAll('style'))) {
		const rawCss = styleEl.textContent ?? ''
		const hasAtRule = /@/.test(rawCss.replace(/\/\*[\s\S]*?\*\//g, ''))
		if (!hasAtRule) {
			let inlinedAny = false
			const remaining = transformCssText(rawCss, (selector, decls) => {
				if (selector.includes(':')) return decls
				const matched = safeQuerySelectorAll(innerRoot, selector)
				if (matched.length === 0) return []
				for (const target of matched) {
					if (target.closest('mask, clipPath, clippath, filter')) continue
					for (const decl of decls) {
						// Do not overwrite an existing inline style on the same element
						if (!hasInlineStyleProp(target.getAttribute('style'), decl.prop)) {
							setInlineStyleProperty(target, decl.prop, decl.value)
						}
					}
				}
				inlinedAny = true
				return []
			})
			if (remaining.replace(/[\s{}]/g, '').length === 0) {
				styleEl.remove()
				continue
			}
			if (inlinedAny) {
				styleEl.textContent = remaining
			}
		}
		// Fallback: scope remaining selectors under `[data-img-scope="${prefix}"]` safely (preserving @media nesting)
		const scopeCssSelectors = (css: string): string =>
			transformCssText(css, (_selector, decls) => decls)
		const remainingRaw = styleEl.textContent ?? ''
		const hasNestedAt = /@/.test(remainingRaw.replace(/\/\*[\s\S]*?\*\//g, ''))
		if (!hasNestedAt) {
			styleEl.textContent = scopeCssSelectors(remainingRaw)
				.split('}')
				.map((chunk) => {
					const brace = chunk.indexOf('{')
					if (brace === -1) return chunk
					const sel = chunk.slice(0, brace).trim()
					if (!sel) return chunk
					const scopedSel = sel
						.split(',')
						.map((s) => `[data-img-scope="${prefix}"] ${s.trim()}`)
						.join(', ')
					return `${scopedSel} {${chunk.slice(brace + 1)}`
				})
				.join('}')
		}
	}

	// 2. Rename all local IDs and rewrite url(#id) / href="#id" references
	const idMap = new Map<string, string>()
	for (const el of [innerRoot, ...Array.from(innerRoot.querySelectorAll('[id]'))]) {
		const id = el.getAttribute('id')
		if (!id) continue
		const nextId = `${prefix}${id}`
		idMap.set(id, nextId)
		el.setAttribute('id', nextId)
	}

	if (idMap.size === 0) return

	const rewriteRefs = (value: string): string => {
		let next = value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (full, quote: string, id: string) => {
			const mapped = idMap.get(id)
			return mapped ? `url(${quote}#${mapped}${quote})` : full
		})
		if (next.startsWith('#')) {
			const mapped = idMap.get(next.slice(1))
			if (mapped) next = `#${mapped}`
		}
		return next
	}

	for (const el of [innerRoot, ...Array.from(innerRoot.querySelectorAll('*'))]) {
		for (const attr of Array.from(el.attributes)) {
			if (attr.name.toLowerCase() === 'id') continue
			const rewritten = rewriteRefs(attr.value)
			if (rewritten !== attr.value) {
				el.setAttribute(attr.name, rewritten)
			}
		}
	}

	for (const styleEl of Array.from(innerRoot.querySelectorAll('style'))) {
		const text = styleEl.textContent ?? ''
		const rewritten = rewriteRefs(text)
		if (rewritten !== text) {
			styleEl.textContent = rewritten
		}
	}
}

function parseSvgViewBox(el: Element): { x: number; y: number; w: number; h: number } | null {
	const vb = el.getAttribute('viewBox')
	if (vb) {
		const nums = vb
			.trim()
			.split(/[\s,]+/)
			.map(Number)
		if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
			return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] }
		}
	}
	const w = parseFloat(el.getAttribute('width') ?? '')
	const h = parseFloat(el.getAttribute('height') ?? '')
	if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
		return { x: 0, y: 0, w, h }
	}
	return null
}

/**
 * Deterministically inline embedded `<image href="data:image/svg+xml;...">` elements
 * (such as those emitted by tldraw's `getSvgString()` when grouping imported SVGs and copying).
 * Preserves position, scaling, transforms, clip-path/mask/filter, and scopes IDs/CSS.
 */
export function inlineEmbeddedSvgImages(root: Element, depth = 0): number {
	if (depth > 6) return 0
	const doc = root.ownerDocument
	if (!doc) return 0

	let expanded = 0
	const images = Array.from(root.querySelectorAll('image'))

	for (let i = 0; i < images.length; i++) {
		const imgEl = images[i]
		if (!imgEl.parentElement) continue
		if (imgEl.closest('defs, symbol, mask, clipPath, clippath, filter')) continue

		const href = getHrefAttr(imgEl)
		if (!/^data:image\/svg\+xml/i.test(href)) continue

		const decoded = decodeSvgDataUrl(href)
		if (!decoded) continue

		const innerParsed = parseSvgDocument(decoded)
		if (!innerParsed) continue

		const innerRoot = innerParsed.root
		sanitizeSvgElement(innerRoot)

		// Recursively inline any nested SVG images & <use> inside the embedded SVG first
		inlineEmbeddedSvgImages(innerRoot, depth + 1)
		inlineLocalUseElements(innerRoot)

		const scopePrefix = `img${depth}_${i}_`
		scopeEmbeddedSvgIdsAndStyles(innerRoot, scopePrefix)

		const wrapper = doc.createElementNS(SVG_NS, 'g')
		wrapper.setAttribute('data-via-image', '1')
		wrapper.setAttribute('data-img-scope', scopePrefix)

		// Compute placement transform from <image x y width height> and inner viewBox
		const imgX = parseFloat(imgEl.getAttribute('x') ?? '0') || 0
		const imgY = parseFloat(imgEl.getAttribute('y') ?? '0') || 0
		const imgW = parseFloat(imgEl.getAttribute('width') ?? '')
		const imgH = parseFloat(imgEl.getAttribute('height') ?? '')
		const innerBox = parseSvgViewBox(innerRoot)
		const par = (imgEl.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet').trim()

		const transforms: string[] = []
		const existingTransform = imgEl.getAttribute('transform')?.trim()
		if (existingTransform) transforms.push(existingTransform)
		if (imgX !== 0 || imgY !== 0) transforms.push(`translate(${imgX} ${imgY})`)

		if (
			innerBox &&
			Number.isFinite(imgW) &&
			imgW > 0 &&
			Number.isFinite(imgH) &&
			imgH > 0
		) {
			if (par.toLowerCase() === 'none') {
				const sx = imgW / innerBox.w
				const sy = imgH / innerBox.h
				transforms.push(`scale(${sx} ${sy})`)
				if (innerBox.x !== 0 || innerBox.y !== 0) {
					transforms.push(`translate(${-innerBox.x} ${-innerBox.y})`)
				}
			} else {
				const scaleX = imgW / innerBox.w
				const scaleY = imgH / innerBox.h
				const uniform = par.toLowerCase().includes('slice')
					? Math.max(scaleX, scaleY)
					: Math.min(scaleX, scaleY)
				const dx = (imgW - innerBox.w * uniform) / 2
				const dy = (imgH - innerBox.h * uniform) / 2
				if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
					transforms.push(`translate(${round2(dx)} ${round2(dy)})`)
				}
				if (Math.abs(uniform - 1) > 0.0001) {
					transforms.push(`scale(${uniform})`)
				}
				if (innerBox.x !== 0 || innerBox.y !== 0) {
					transforms.push(`translate(${-innerBox.x} ${-innerBox.y})`)
				}
			}
		}

		if (transforms.length > 0) {
			wrapper.setAttribute('transform', transforms.join(' '))
		}

		// Copy non-geometry attributes from <image> (opacity, clip-path, mask, filter, style, etc.)
		for (const attr of Array.from(imgEl.attributes)) {
			const lower = attr.name.toLowerCase()
			if (USE_SKIP_ATTRS.has(lower) || lower === 'transform' || lower === 'preserveaspectratio') {
				continue
			}
			wrapper.setAttribute(attr.name, attr.value)
		}

		// Copy root presentation attributes (fill, stroke, color, stroke-width, etc.) from inner <svg>
		for (const attr of Array.from(innerRoot.attributes)) {
			const lower = attr.name.toLowerCase()
			if (
				lower === 'xmlns' ||
				lower === 'xmlns:xlink' ||
				lower === 'viewbox' ||
				lower === 'width' ||
				lower === 'height' ||
				lower === 'x' ||
				lower === 'y' ||
				lower === 'version' ||
				lower === 'preserveaspectratio' ||
				lower === 'id'
			) {
				continue
			}
			if (!wrapper.hasAttribute(attr.name)) {
				wrapper.setAttribute(attr.name, attr.value)
			}
		}

		for (const child of Array.from(innerRoot.children)) {
			const imported = doc.importNode(child, true) as Element
			imported.setAttribute('data-via-image', '1')
			for (const desc of Array.from(imported.querySelectorAll('*'))) {
				desc.setAttribute('data-via-image', '1')
			}
			wrapper.appendChild(imported)
		}

		imgEl.parentElement.replaceChild(wrapper, imgEl)
		expanded++
	}

	return expanded
}

/**
 * Deterministically inline local `<use href="#id">` references into `<g>` wrappers
 * (skipping `<mask>`, `<clipPath>`, `<filter>`, and `<defs>` definitions).
 * Protects against cycles and excessive nesting depth so element indices stay identical
 * across `extractSvgColorParts`, `recolorSvgMarkup`, and `renderSvgHighlightPreview`.
 */
export function inlineLocalUseElements(root: Element): number {
	const doc = root.ownerDocument
	if (!doc) return 0
	let expanded = 0

	const expandNode = (useEl: Element, depth: number, visited: Set<string>) => {
		if (depth > 8) return
		if (!useEl.parentElement) return
		if (useEl.closest('defs, symbol, mask, clipPath, clippath, filter')) return

		const rawHref = getHrefAttr(useEl)
		if (!rawHref.startsWith('#')) return
		const refId = rawHref.slice(1)
		if (!refId || visited.has(refId)) return

		const target = getLocalUseTarget(root, refId)
		if (!target) return

		const targetTag = target.tagName.toLowerCase()
		if (targetTag === 'mask' || targetTag === 'clippath' || targetTag === 'filter') return

		const wrapper = doc.createElementNS(SVG_NS, 'g')
		wrapper.setAttribute('data-via-use', '1')

		// Preserve transform, x/y offset, and symbol viewBox scaling on wrapper
		const x = parseFloat(useEl.getAttribute('x') ?? '0')
		const y = parseFloat(useEl.getAttribute('y') ?? '0')
		const useW = parseFloat(useEl.getAttribute('width') ?? '')
		const useH = parseFloat(useEl.getAttribute('height') ?? '')
		const useTransform = useEl.getAttribute('transform')?.trim() ?? ''
		const transformParts: string[] = []
		if (useTransform) transformParts.push(useTransform)
		if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) {
			transformParts.push(`translate(${x} ${y})`)
		}
		if (targetTag === 'symbol') {
			const symBox = parseSvgViewBox(target)
			if (symBox && Number.isFinite(useW) && useW > 0 && Number.isFinite(useH) && useH > 0) {
				const sx = useW / symBox.w
				const sy = useH / symBox.h
				const s = Math.min(sx, sy)
				if (Math.abs(s - 1) > 0.0001) transformParts.push(`scale(${s})`)
				if (symBox.x !== 0 || symBox.y !== 0) {
					transformParts.push(`translate(${-symBox.x} ${-symBox.y})`)
				}
			}
		}
		if (transformParts.length > 0) {
			wrapper.setAttribute('transform', transformParts.join(' '))
		}

		// Copy presentation / style attributes from <use> onto wrapper
		for (const attr of Array.from(useEl.attributes)) {
			const lower = attr.name.toLowerCase()
			if (USE_SKIP_ATTRS.has(lower) || lower === 'transform') continue
			wrapper.setAttribute(attr.name, attr.value)
		}

		if (targetTag === 'symbol') {
			for (const child of Array.from(target.children)) {
				const clonedChild = child.cloneNode(true) as Element
				if (clonedChild.removeAttribute) clonedChild.removeAttribute('id')
				clonedChild.setAttribute('data-via-use', '1')
				for (const desc of Array.from(clonedChild.querySelectorAll('*'))) {
					desc.removeAttribute('id')
					desc.setAttribute('data-via-use', '1')
				}
				wrapper.appendChild(clonedChild)
			}
		} else {
			const cloned = target.cloneNode(true) as Element
			cloned.removeAttribute('id')
			cloned.setAttribute('data-via-use', '1')
			for (const desc of Array.from(cloned.querySelectorAll('*'))) {
				desc.removeAttribute('id')
				desc.setAttribute('data-via-use', '1')
			}
			wrapper.appendChild(cloned)
		}

		useEl.parentElement.replaceChild(wrapper, useEl)
		expanded++

		const nextVisited = new Set(visited)
		nextVisited.add(refId)
		for (const nestedUse of Array.from(wrapper.querySelectorAll('use'))) {
			expandNode(nestedUse, depth + 1, nextVisited)
		}
	}

	const initialUses = Array.from(root.querySelectorAll('use'))
	for (const useEl of initialUses) {
		expandNode(useEl, 0, new Set())
	}

	return expanded
}

function getElementGroupPath(el: Element, root: Element): string {
	const segments: string[] = []
	let cur = el.parentElement
	while (cur && cur !== root) {
		if (cur.tagName.toLowerCase() === 'g') {
			const id = cur.getAttribute('id')?.trim()
			const cls = cur.getAttribute('class')?.trim()?.split(/\s+/)[0]
			if (id) segments.push(`#${id}`)
			else if (cls) segments.push(`.${cls}`)
			else if (cur.getAttribute('data-via-image') === '1') segments.push('svg')
			else if (cur.getAttribute('data-via-use') === '1') segments.push('use')
			else segments.push('g')
		}
		cur = cur.parentElement
	}
	return segments.reverse().join(' › ')
}

function isShapeClosed(el: Element, tag: string): boolean {
	if (tag === 'circle' || tag === 'ellipse' || tag === 'rect' || tag === 'polygon') {
		return true
	}
	if (tag === 'path') {
		const d = el.getAttribute('d') ?? ''
		return /[Zz]/.test(d)
	}
	return false
}

/**
 * Decode a `data:image/svg+xml` URL (base64 or URL-encoded UTF-8) into raw SVG markup.
 */
export function decodeSvgDataUrl(src: string | null | undefined): string | null {
	if (!src || typeof src !== 'string') return null
	const trimmed = src.trim()
	if (!trimmed) return null

	if (/^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!DOCTYPE[\s\S]*?>\s*)?<svg[\s>]/i.test(trimmed)) {
		return trimmed
	}

	const match = trimmed.match(/^data:image\/svg\+xml([^,]*),([\s\S]*)$/i)
	if (!match) return null

	const meta = match[1].toLowerCase()
	const payload = match[2]

	try {
		if (meta.includes(';base64')) {
			const cleaned = payload.replace(/\s+/g, '')
			const binary = atob(cleaned)
			const bytes = new Uint8Array(binary.length)
			for (let i = 0; i < binary.length; i++) {
				bytes[i] = binary.charCodeAt(i)
			}
			return new TextDecoder('utf-8').decode(bytes)
		}
		return decodeURIComponent(payload)
	} catch {
		try {
			return unescape(payload)
		} catch {
			return null
		}
	}
}

/**
 * Encode SVG markup as a cross-browser UTF-8 data URL.
 */
export function encodeSvgDataUrl(svgText: string): string {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`
}

/**
 * Read a CSS/SVG color value and return normalized `#RRGGBB` hex if it is a concrete visible color.
 * Returns null for `none`, `transparent`, zero-alpha colors, `url(...)`, or `inherit`.
 */
export function normalizeColorToHex(raw: string | null | undefined): string | null {
	if (!raw) return null
	const v = stripImportant(raw).trim()
	if (!v) return null
	const lower = v.toLowerCase()
	if (NON_PAINT_VALUES.has(lower) || lower === 'currentcolor' || lower.startsWith('url(')) {
		return null
	}

	const hexMatch = v.match(HEX_COLOR_RE)
	if (hexMatch) {
		const h = hexMatch[1]
		if (h.length === 3) {
			return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase()
		}
		if (h.length === 4) {
			if (parseInt(h[3] + h[3], 16) === 0) return null
			return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase()
		}
		if (h.length === 6) {
			return `#${h}`.toUpperCase()
		}
		if (h.length === 8) {
			if (parseInt(h.slice(6, 8), 16) === 0) return null
			return `#${h.slice(0, 6)}`.toUpperCase()
		}
	}

	const rgb = lower.match(/^rgba?\(\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/)
	if (rgb) {
		if (rgb[7] !== undefined) {
			const a = rgb[8] === '%' ? parseFloat(rgb[7]) / 100 : parseFloat(rgb[7])
			if (a <= 0) return null
		}
		const r = rgb[2] === '%' ? (parseFloat(rgb[1]) / 100) * 255 : parseFloat(rgb[1])
		const g = rgb[4] === '%' ? (parseFloat(rgb[3]) / 100) * 255 : parseFloat(rgb[3])
		const b = rgb[6] === '%' ? (parseFloat(rgb[5]) / 100) * 255 : parseFloat(rgb[5])
		return rgbToHex(r, g, b)
	}

	// Browser fallback for named colors, hsl(), oklch(), lab(), etc.
	if (typeof document !== 'undefined') {
		const probe = document.createElement('span')
		probe.style.color = ''
		probe.style.color = v
		if (probe.style.color) {
			document.body.appendChild(probe)
			const computed = getComputedStyle(probe).color
			probe.remove()
			if (computed && computed !== v) {
				return normalizeColorToHex(computed)
			}
		}
	}

	return null
}

function rgbToHex(r: number, g: number, b: number): string {
	return (
		'#' +
		[r, g, b]
			.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0'))
			.join('')
			.toUpperCase()
	)
}

function stripImportant(value: string): string {
	return value.replace(/\s*!important\s*$/i, '').trim()
}

function isNoneOrTransparent(value: string): boolean {
	const v = stripImportant(value).toLowerCase()
	if (v === 'none' || v === 'transparent') return true
	const rgba = v.match(/^rgba?\([^,]+,[^,]+,[^,]+,\s*([\d.]+)(%?)\s*\)$/)
	if (rgba && parseFloat(rgba[1]) <= 0) return true
	const slash = v.match(/\/\s*([\d.]+)(%?)\s*\)$/)
	if (slash && parseFloat(slash[1]) <= 0) return true
	const hex = v.match(HEX_COLOR_RE)
	if (hex) {
		if (hex[1].length === 4 && parseInt(hex[1][3] + hex[1][3], 16) === 0) return true
		if (hex[1].length === 8 && parseInt(hex[1].slice(6, 8), 16) === 0) return true
	}
	return false
}

function isUrlPaint(value: string): boolean {
	return /^url\(/i.test(stripImportant(value))
}

function isInheritLike(value: string): boolean {
	const v = stripImportant(value).toLowerCase()
	return v === 'inherit' || v === 'initial' || v === 'unset' || v === 'revert'
}

/**
 * Check if a TLImageAsset represents an SVG image.
 */
export function isSvgImageAsset(asset: TLImageAsset | undefined | null): boolean {
	if (!asset || asset.type !== 'image') return false
	const meta = asset.meta as Record<string, unknown> | undefined
	if (typeof meta?.originalSvg === 'string' && meta.originalSvg.trim().length > 0) return true
	if (asset.props.mimeType === 'image/svg+xml') return true
	if (typeof asset.props.src === 'string' && /^data:image\/svg\+xml/i.test(asset.props.src.trim())) {
		return true
	}
	if (typeof asset.props.name === 'string' && /\.svg$/i.test(asset.props.name.trim())) {
		return true
	}
	return false
}

/**
 * Check if a shape is a TLImageShape backed by an SVG asset.
 */
export function getSvgImageAssetForShape(editor: Editor, shape: TLShape | undefined): TLImageAsset | null {
	if (!shape || shape.type !== 'image') return null
	const imageShape = shape as TLImageShape
	if (!imageShape.props.assetId) return null
	const asset = editor.getAsset(imageShape.props.assetId)
	if (!asset || asset.type !== 'image') return null
	return isSvgImageAsset(asset) ? asset : null
}

export function isSvgImageShape(editor: Editor, shape: TLShape | undefined): shape is TLImageShape {
	return getSvgImageAssetForShape(editor, shape) !== null
}

/**
 * Cache of original SVG strings keyed by assetId so repeated recolors always
 * transform the clean original markup rather than compounding edits.
 */
const originalSvgCache = new Map<string, string>()

export function cacheOriginalSvg(assetId: string, svgText: string) {
	originalSvgCache.set(assetId, svgText)
}

/**
 * Retrieve the original (un-recolored) SVG markup for a TLImageAsset.
 * Works for freshly imported SVGs, pasted SVGs, data URLs, blob URLs, and saved .tldr files.
 */
export async function getOriginalSvgForAsset(asset: TLImageAsset): Promise<string | null> {
	const meta = asset.meta as Record<string, unknown> | undefined
	if (typeof meta?.originalSvg === 'string' && meta.originalSvg.trim().length > 0) {
		originalSvgCache.set(asset.id, meta.originalSvg)
		return meta.originalSvg
	}

	const cached = originalSvgCache.get(asset.id)
	if (cached) return cached

	const decoded = decodeSvgDataUrl(asset.props.src)
	if (decoded) {
		originalSvgCache.set(asset.id, decoded)
		return decoded
	}

	if (asset.props.src && /^(blob:|https?:|\/)/i.test(asset.props.src)) {
		try {
			const res = await fetch(asset.props.src)
			if (res.ok) {
				const text = await res.text()
				if (/<svg[\s>]/i.test(text)) {
					originalSvgCache.set(asset.id, text)
					return text
				}
			}
		} catch {
			// Ignore network/CORS failures gracefully
		}
	}

	return null
}

/**
 * Synchronous best-effort read of original SVG markup (works for meta, cache, and data URLs).
 */
export function getOriginalSvgForAssetSync(asset: TLImageAsset): string | null {
	const meta = asset.meta as Record<string, unknown> | undefined
	if (typeof meta?.originalSvg === 'string' && meta.originalSvg.trim().length > 0) {
		return meta.originalSvg
	}
	const cached = originalSvgCache.get(asset.id)
	if (cached) return cached
	return decodeSvgDataUrl(asset.props.src)
}

interface ParsedDeclaration {
	prop: string
	value: string
	important: boolean
}

function parseDeclarations(declText: string): ParsedDeclaration[] {
	const result: ParsedDeclaration[] = []
	let current = ''
	let parenDepth = 0
	let quote: string | null = null

	const pushCurrent = () => {
		const trimmed = current.trim()
		current = ''
		if (!trimmed) return
		const colonIdx = trimmed.indexOf(':')
		if (colonIdx === -1) return
		const prop = trimmed.slice(0, colonIdx).trim().toLowerCase()
		let rawVal = trimmed.slice(colonIdx + 1).trim()
		const important = /!\s*important$/i.test(rawVal)
		if (important) {
			rawVal = rawVal.replace(/\s*!\s*important$/i, '').trim()
		}
		if (prop) {
			result.push({ prop, value: rawVal, important })
		}
	}

	for (let i = 0; i < declText.length; i++) {
		const ch = declText[i]
		if (quote) {
			current += ch
			if (ch === quote && declText[i - 1] !== '\\') quote = null
		} else if (ch === '"' || ch === "'") {
			quote = ch
			current += ch
		} else if (ch === '(') {
			parenDepth++
			current += ch
		} else if (ch === ')') {
			parenDepth = Math.max(0, parenDepth - 1)
			current += ch
		} else if (ch === ';' && parenDepth === 0) {
			pushCurrent()
		} else {
			current += ch
		}
	}
	pushCurrent()
	return result
}

function serializeDeclarations(decls: ParsedDeclaration[]): string {
	return decls.map((d) => `${d.prop}: ${d.value}${d.important ? ' !important' : ''}`).join('; ')
}

function rewritePaintValue(
	prop: string,
	value: string,
	options: SvgRecolorOptions,
	opts?: { inGradientStop?: boolean }
): string | null {
	if (isInheritLike(value)) return value

	if (prop === 'fill') {
		if (isNoneOrTransparent(value)) return value
		if (options.fillEnabled === false) return 'none'
		if (options.fill !== undefined && !isUrlPaint(value)) return options.fill
		return value
	}

	if (prop === 'stroke') {
		if (isNoneOrTransparent(value)) return value
		if (options.strokeEnabled === false) return 'none'
		if (options.stroke !== undefined && !isUrlPaint(value)) return options.stroke
		return value
	}

	if (prop === 'color') {
		if (isNoneOrTransparent(value)) return value
		if (options.stroke !== undefined && options.strokeEnabled !== false && options.fill === undefined) {
			return options.stroke
		}
		if (options.fill !== undefined && options.fillEnabled !== false) {
			return options.fill
		}
		if (options.stroke !== undefined && options.strokeEnabled !== false) {
			return options.stroke
		}
		return value
	}

	if (prop === 'stop-color' || (opts?.inGradientStop && prop === 'stop-color')) {
		if (isNoneOrTransparent(value)) return value
		if (options.fill !== undefined && options.fillEnabled !== false) return options.fill
		if (options.stroke !== undefined && options.strokeEnabled !== false) return options.stroke
		return value
	}

	if (prop === 'fill-opacity') {
		if (options.fillOpacity !== undefined) return String(round2(clamp01(options.fillOpacity)))
		return value
	}

	if (prop === 'stroke-opacity') {
		if (options.strokeOpacity !== undefined) return String(round2(clamp01(options.strokeOpacity)))
		return value
	}

	if (prop === 'stroke-width') {
		if (options.strokeWidth !== undefined) return String(round2(options.strokeWidth))
		return value
	}

	if (prop === 'stroke-linecap') {
		if (options.strokeLinecap !== undefined) return options.strokeLinecap
		return value
	}

	if (prop === 'stroke-linejoin') {
		if (options.strokeLinejoin !== undefined) return options.strokeLinejoin
		return value
	}

	return null
}

/**
 * Walk a CSS stylesheet text, preserving @media / @supports wrappers, and rewrite
 * color/paint declarations inside rule blocks. Also collects selector info for
 * detecting CSS-assigned fills/strokes.
 */
function transformCssText(
	cssText: string,
	onRule: (selector: string, decls: ParsedDeclaration[]) => ParsedDeclaration[]
): string {
	// Strip CSS comments safely
	const cleaned = cssText.replace(/\/\*[\s\S]*?\*\//g, '')
	let out = ''
	let i = 0
	const len = cleaned.length

	while (i < len) {
		// Skip whitespace
		while (i < len && /\s/.test(cleaned[i])) {
			out += cleaned[i++]
		}
		if (i >= len) break

		// Read prelude up to `{` or `;`
		const start = i
		let braceIdx = -1
		let semiIdx = -1
		let quote: string | null = null
		while (i < len) {
			const ch = cleaned[i]
			if (quote) {
				if (ch === quote && cleaned[i - 1] !== '\\') quote = null
			} else if (ch === '"' || ch === "'") {
				quote = ch
			} else if (ch === '{') {
				braceIdx = i
				break
			} else if (ch === ';') {
				semiIdx = i
				break
			}
			i++
		}

		if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
			// Standalone statement (@import, @charset, etc.)
			out += cleaned.slice(start, semiIdx + 1)
			i = semiIdx + 1
			continue
		}

		if (braceIdx === -1) {
			out += cleaned.slice(start)
			break
		}

		const selector = cleaned.slice(start, braceIdx).trim()

		// Find matching closing brace
		let depth = 1
		let j = braceIdx + 1
		quote = null
		while (j < len && depth > 0) {
			const ch = cleaned[j]
			if (quote) {
				if (ch === quote && cleaned[j - 1] !== '\\') quote = null
			} else if (ch === '"' || ch === "'") {
				quote = ch
			} else if (ch === '{') {
				depth++
			} else if (ch === '}') {
				depth--
			}
			j++
		}

		const body = cleaned.slice(braceIdx + 1, Math.max(braceIdx + 1, j - 1))
		i = j

		if (/^@(media|supports|layer|container|scope|document)/i.test(selector)) {
			out += `${selector} { ${transformCssText(body, onRule)} }`
		} else if (/^@/i.test(selector)) {
			// @keyframes, @font-face, etc. — leave unchanged
			out += `${selector} { ${body} }`
		} else {
			const decls = parseDeclarations(body)
			const updated = onRule(selector, decls)
			out += `${selector} { ${serializeDeclarations(updated)} }`
		}
	}

	return out
}

function isInsideExcludedDefinition(el: Element): boolean {
	return el.closest('mask, clipPath, clippath, filter') !== null
}

function parseSvgDocument(svgText: string): { doc: Document; root: Element } | null {
	const normalized = ensureSvgXmlns(svgText)
	const doc = new DOMParser().parseFromString(normalized, 'image/svg+xml')
	const root = doc.documentElement
	if (!root || doc.querySelector('parsererror') || root.tagName.toLowerCase() !== 'svg') {
		return null
	}
	return { doc, root }
}

function safeQuerySelectorAll(root: Element, selectorList: string): Element[] {
	const matches: Element[] = []
	for (const part of selectorList.split(',')) {
		const sel = part.trim()
		if (!sel || sel.includes(':hover') || sel.includes('::')) continue
		try {
			if (root.matches(sel)) matches.push(root)
		} catch {
			// Ignore unsupported selectors
		}
		try {
			matches.push(...Array.from(root.querySelectorAll(sel)))
		} catch {
			// Ignore unsupported selectors
		}
	}
	return matches
}

/**
 * Inspect an SVG markup string to discover whether it contains visible fills/strokes
 * and detect representative starting colors for the properties panel.
 */
export function inspectSvgPaints(svgText: string): SvgPaintInfo {
	const parsed = parseSvgDocument(svgText)
	if (!parsed) {
		return {
			hasFill: true,
			hasStroke: false,
			detectedFill: null,
			detectedStroke: null,
			detectedStrokeWidth: null,
		}
	}

	const { root } = parsed
	sanitizeSvgElement(root)
	inlineEmbeddedSvgImages(root)
	inlineLocalUseElements(root)
	let hasFill = false
	let hasStroke = false
	let detectedFill: string | null = null
	let detectedStroke: string | null = null
	let detectedStrokeWidth: number | null = null

	const cssFillByEl = new WeakMap<Element, string>()
	const cssStrokeByEl = new WeakMap<Element, string>()
	const cssStrokeWidthByEl = new WeakMap<Element, number>()

	// 1. Collect inline <style> declarations mapped to matched elements
	for (const styleEl of Array.from(root.querySelectorAll('style'))) {
		transformCssText(styleEl.textContent ?? '', (selector, decls) => {
			const matched = safeQuerySelectorAll(root, selector)
			for (const decl of decls) {
				if (decl.prop === 'fill') {
					for (const el of matched) cssFillByEl.set(el, decl.value)
					if (!isNoneOrTransparent(decl.value)) {
						hasFill = true
						if (!detectedFill) detectedFill = normalizeColorToHex(decl.value)
					}
				} else if (decl.prop === 'stroke') {
					for (const el of matched) cssStrokeByEl.set(el, decl.value)
					if (!isNoneOrTransparent(decl.value)) {
						hasStroke = true
						if (!detectedStroke) detectedStroke = normalizeColorToHex(decl.value)
					}
				} else if (decl.prop === 'stroke-width') {
					const num = parseFloat(decl.value)
					if (Number.isFinite(num) && num > 0) {
						for (const el of matched) cssStrokeWidthByEl.set(el, num)
						if (detectedStrokeWidth === null) detectedStrokeWidth = num
					}
				} else if (decl.prop === 'stop-color' && !isNoneOrTransparent(decl.value)) {
					hasFill = true
					if (!detectedFill) detectedFill = normalizeColorToHex(decl.value)
				}
			}
			return decls
		})
	}

	// Determine effective inherited fill/stroke for an element
	const getEffectiveAttr = (el: Element, prop: 'fill' | 'stroke'): string | null => {
		let cur: Element | null = el
		while (cur) {
			const inlineStyle = cur.getAttribute('style')
			if (inlineStyle) {
				const decls = parseDeclarations(inlineStyle)
				const found = decls.filter((d) => d.prop === prop).pop()
				if (found && !isInheritLike(found.value)) return found.value
			}
			const cssVal = prop === 'fill' ? cssFillByEl.get(cur) : cssStrokeByEl.get(cur)
			if (cssVal && !isInheritLike(cssVal)) return cssVal

			const attrVal = cur.getAttribute(prop)
			if (attrVal && !isInheritLike(attrVal)) return attrVal

			if (cur === root) break
			cur = cur.parentElement
		}
		return null
	}

	// 2. Inspect visible elements
	const allElements = [root, ...Array.from(root.querySelectorAll('*'))]
	for (const el of allElements) {
		if (isInsideExcludedDefinition(el)) continue
		const tag = el.tagName.toLowerCase()

		if (tag === 'stop') {
			const inlineDecls = el.getAttribute('style') ? parseDeclarations(el.getAttribute('style')!) : []
			const stopColor =
				inlineDecls.find((d) => d.prop === 'stop-color')?.value ?? el.getAttribute('stop-color')
			if (stopColor && !isNoneOrTransparent(stopColor)) {
				hasFill = true
				if (!detectedFill) detectedFill = normalizeColorToHex(stopColor)
			}
			continue
		}

		if (el.closest('defs, symbol')) continue

		if (FILLABLE_TAGS.has(tag)) {
			const effFill = getEffectiveAttr(el, 'fill')
			if (effFill === null) {
				// Implicit SVG default fill is black
				hasFill = true
				if (!detectedFill) detectedFill = '#000000'
			} else if (!isNoneOrTransparent(effFill)) {
				hasFill = true
				if (!detectedFill) {
					detectedFill =
						effFill.toLowerCase() === 'currentcolor'
							? normalizeColorToHex(root.getAttribute('color')) ?? '#000000'
							: normalizeColorToHex(effFill)
				}
			}
		}

		if (STROKABLE_TAGS.has(tag)) {
			const effStroke = getEffectiveAttr(el, 'stroke')
			if (effStroke && !isNoneOrTransparent(effStroke)) {
				hasStroke = true
				if (!detectedStroke) {
					detectedStroke =
						effStroke.toLowerCase() === 'currentcolor'
							? normalizeColorToHex(root.getAttribute('color')) ?? '#000000'
							: normalizeColorToHex(effStroke)
				}
				const swAttr = el.getAttribute('stroke-width') ?? String(cssStrokeWidthByEl.get(el) ?? '')
				const swNum = parseFloat(swAttr)
				if (detectedStrokeWidth === null && Number.isFinite(swNum) && swNum > 0) {
					detectedStrokeWidth = swNum
				}
			}
		}
	}

	// If nothing explicitly matched (e.g., complex SVG with <use>/<symbol>), allow fill editing by default
	if (!hasFill && !hasStroke) {
		hasFill = true
	}

	return {
		hasFill,
		hasStroke,
		detectedFill,
		detectedStroke,
		detectedStrokeWidth,
	}
}

function resolveOriginalHex(raw: string | null | undefined, rootColorHex: string): string | null {
	if (!raw) return null
	const clean = stripImportant(raw).trim()
	if (!clean || isNoneOrTransparent(clean) || isUrlPaint(clean) || isInheritLike(clean)) return null
	if (clean.toLowerCase() === 'currentcolor') return rootColorHex
	return normalizeColorToHex(clean)
}

function setInlineStyleProperty(el: Element, prop: string, value: string) {
	const raw = el.getAttribute('style') ?? ''
	const decls = raw ? parseDeclarations(raw) : []
	const lower = prop.toLowerCase()
	const filtered = decls.filter((d) => d.prop !== lower)
	filtered.push({ prop: lower, value, important: false })
	el.setAttribute('style', serializeDeclarations(filtered))
}

function hasInlineStyleProp(styleRaw: string | null | undefined, prop: string): boolean {
	if (!styleRaw) return false
	const target = prop.toLowerCase()
	return parseDeclarations(styleRaw).some((d) => d.prop === target)
}

function getFriendlyElementLabel(el: Element, tag: string, tagOrdinal: number, kind: SvgPaintKind): string {
	const kindLabel = kind === 'fill' ? 'Remplissage' : kind === 'stroke' ? 'Contour' : 'Dégradé'
	const id = el.getAttribute('id')?.trim()
	if (id) return `#${id} · ${kindLabel}`
	const ariaLabel = el.getAttribute('aria-label')?.trim()
	if (ariaLabel) return `${ariaLabel} · ${kindLabel}`
	const className = el.getAttribute('class')?.trim()?.split(/\s+/)[0]
	if (className) return `.${className} · ${kindLabel}`
	return `${tag} ${tagOrdinal} · ${kindLabel}`
}

/**
 * Extract individual colorable parts from an SVG markup string:
 * - `byColor`: unique (fill/stroke/stop, originalHex) pairs across attributes, inline styles, and `<style>` blocks
 * - `byElement`: individual drawable shape elements so identical-color parts can be recolored independently
 */
export function extractSvgColorParts(
	originalSvg: string,
	currentStyle: SvgRecolorOptions = {}
): ExtractedSvgParts {
	const parsed = parseSvgDocument(originalSvg)
	if (!parsed) return { byColor: [], byElement: [] }

	const { root } = parsed
	sanitizeSvgElement(root)
	inlineEmbeddedSvgImages(root)
	inlineLocalUseElements(root)

	const rootColorHex = normalizeColorToHex(root.getAttribute('color')) ?? '#000000'
	const cssFillByEl = new WeakMap<Element, string>()
	const cssStrokeByEl = new WeakMap<Element, string>()
	const cssStrokeWidthByEl = new WeakMap<Element, number>()
	const cssOpacityByEl = new WeakMap<Element, number>()
	const colorOverrides = currentStyle.colorOverrides ?? {}
	const elementOverrides = currentStyle.elementOverrides ?? {}
	const elementPropsOverrides = currentStyle.elementProps ?? {}

	// Map `<style>` rules to matched elements
	for (const styleEl of Array.from(root.querySelectorAll('style'))) {
		transformCssText(styleEl.textContent ?? '', (selector, decls) => {
			const matched = safeQuerySelectorAll(root, selector)
			for (const decl of decls) {
				if (decl.prop === 'fill') {
					for (const el of matched) cssFillByEl.set(el, decl.value)
				} else if (decl.prop === 'stroke') {
					for (const el of matched) cssStrokeByEl.set(el, decl.value)
				} else if (decl.prop === 'stroke-width') {
					const num = parseFloat(decl.value)
					if (Number.isFinite(num) && num >= 0) {
						for (const el of matched) cssStrokeWidthByEl.set(el, num)
					}
				} else if (decl.prop === 'opacity') {
					const num = parseFloat(decl.value)
					if (Number.isFinite(num)) {
						for (const el of matched) cssOpacityByEl.set(el, clamp01(num))
					}
				}
			}
			return decls
		})
	}

	const getEffectiveOriginal = (el: Element, prop: 'fill' | 'stroke'): string | null => {
		let cur: Element | null = el
		while (cur) {
			const inlineStyle = cur.getAttribute('style')
			if (inlineStyle) {
				const decls = parseDeclarations(inlineStyle)
				const found = decls.filter((d) => d.prop === prop).pop()
				if (found && !isInheritLike(found.value)) return found.value
			}
			const cssVal = prop === 'fill' ? cssFillByEl.get(cur) : cssStrokeByEl.get(cur)
			if (cssVal && !isInheritLike(cssVal)) return cssVal

			const attrVal = cur.getAttribute(prop)
			if (attrVal && !isInheritLike(attrVal)) return attrVal

			if (cur === root) break
			cur = cur.parentElement
		}
		return null
	}

	const getEffectiveNumeric = (el: Element, prop: 'stroke-width' | 'opacity'): number | null => {
		let cur: Element | null = el
		while (cur) {
			const inlineStyle = cur.getAttribute('style')
			if (inlineStyle) {
				const decls = parseDeclarations(inlineStyle)
				const found = decls.filter((d) => d.prop === prop).pop()
				if (found && !isInheritLike(found.value)) {
					const num = parseFloat(found.value)
					if (Number.isFinite(num)) return prop === 'opacity' ? clamp01(num) : num
				}
			}
			const cssVal = prop === 'stroke-width' ? cssStrokeWidthByEl.get(cur) : cssOpacityByEl.get(cur)
			if (cssVal !== undefined) return cssVal

			const attrVal = cur.getAttribute(prop)
			if (attrVal && !isInheritLike(attrVal)) {
				const num = parseFloat(attrVal)
				if (Number.isFinite(num)) return prop === 'opacity' ? clamp01(num) : num
			}

			if (prop === 'opacity') break // opacity doesn't inherit as a scalar property value
			if (cur === root) break
			cur = cur.parentElement
		}
		return null
	}

	const colorMap = new Map<string, SvgColorPart>()
	const byElement: SvgColorPart[] = []
	const tagCounts = new Map<string, number>()

	const recordColorPart = (
		kind: SvgPaintKind,
		originalHex: string,
		elIndex: number,
		currentHex: string
	) => {
		const key = `${kind}:${originalHex}`
		const existing = colorMap.get(key)
		if (existing) {
			existing.count++
			if (!existing.elementIndices.includes(elIndex)) existing.elementIndices.push(elIndex)
			return
		}
		const globalHex =
			kind === 'fill' && currentStyle.fillEnabled !== false
				? currentStyle.fill
				: kind === 'stroke' && currentStyle.strokeEnabled !== false
					? currentStyle.stroke
					: kind === 'stop' && currentStyle.fillEnabled !== false
						? currentStyle.fill
						: undefined
		const effectiveCurrent = (colorOverrides[key] ?? globalHex ?? currentHex).toUpperCase()
		const labelPrefix =
			kind === 'fill' ? 'Remplissage' : kind === 'stroke' ? 'Contour' : 'Dégradé'
		colorMap.set(key, {
			id: key,
			kind,
			originalColor: originalHex,
			currentColor: effectiveCurrent,
			label: labelPrefix,
			count: 1,
			elementIndices: [elIndex],
			modified: effectiveCurrent !== originalHex,
		})
	}

	const allElements = [root, ...Array.from(root.querySelectorAll('*'))]
	for (let idx = 0; idx < allElements.length; idx++) {
		const el = allElements[idx]
		if (isInsideExcludedDefinition(el)) continue
		const tag = el.tagName.toLowerCase()
		const elPropOverride = elementPropsOverrides[String(idx)]
		const viaUse = el.getAttribute('data-via-use') === '1'
		const viaImage = el.getAttribute('data-via-image') === '1'
		const groupPath = getElementGroupPath(el, root)
		const baseOpacity = elPropOverride?.opacity ?? getEffectiveNumeric(el, 'opacity') ?? 1
		const baseStrokeWidth =
			elPropOverride?.strokeWidth ??
			currentStyle.strokeWidth ??
			getEffectiveNumeric(el, 'stroke-width') ??
			1
		const hasPropOverride =
			elPropOverride?.opacity !== undefined || elPropOverride?.strokeWidth !== undefined

		if (tag === 'stop') {
			const inlineDecls = el.getAttribute('style') ? parseDeclarations(el.getAttribute('style')!) : []
			const rawStop =
				inlineDecls.filter((d) => d.prop === 'stop-color').pop()?.value ??
				el.getAttribute('stop-color')
			const origHex = resolveOriginalHex(rawStop, rootColorHex)
			if (!origHex) continue

			const elKey = `${idx}:stop`
			const colorKey = `stop:${origHex}`
			const currentHex = (
				elementOverrides[elKey] ??
				colorOverrides[colorKey] ??
				(currentStyle.fillEnabled !== false ? currentStyle.fill : undefined) ??
				origHex
			).toUpperCase()
			const ordinal = (tagCounts.get('stop') ?? 0) + 1
			tagCounts.set('stop', ordinal)

			recordColorPart('stop', origHex, idx, currentHex)
			byElement.push({
				id: `el:${elKey}`,
				kind: 'stop',
				originalColor: origHex,
				currentColor: currentHex,
				label: getFriendlyElementLabel(el, 'stop', ordinal, 'stop'),
				count: 1,
				elementIndices: [idx],
				modified: currentHex !== origHex,
				tagName: 'stop',
				groupPath,
				viaUse,
				viaImage,
			})
			continue
		}

		if (el.closest('defs, symbol')) continue

		const isShapeTag = FILLABLE_TAGS.has(tag) || STROKABLE_TAGS.has(tag)
		if (!isShapeTag) continue

		const ordinal = (tagCounts.get(tag) ?? 0) + 1
		tagCounts.set(tag, ordinal)
		const closed = isShapeClosed(el, tag)

		if (FILLABLE_TAGS.has(tag)) {
			const effFill = getEffectiveOriginal(el, 'fill')
			const origHex =
				effFill === null ? '#000000' : resolveOriginalHex(effFill, rootColorHex)
			const elKey = `${idx}:fill`
			const elOverride = elementOverrides[elKey]
			const fallbackFillHex = (
				currentStyle.fill && normalizeColorToHex(currentStyle.fill)
					? currentStyle.fill
					: '#FF5733'
			).toUpperCase()

			if (origHex) {
				const colorKey = `fill:${origHex}`
				const isDisabledByEl = elOverride?.toLowerCase() === 'none'
				const isDisabledGlobal = !elOverride && currentStyle.fillEnabled === false
				const enabled = !isDisabledByEl && !isDisabledGlobal
				const rawCurrent =
					elOverride && elOverride.toLowerCase() !== 'none'
						? elOverride
						: colorOverrides[colorKey] ??
							(currentStyle.fillEnabled !== false ? currentStyle.fill : undefined) ??
							origHex
				const currentHex = rawCurrent.toUpperCase()

				recordColorPart('fill', origHex, idx, currentHex)
				byElement.push({
					id: `el:${elKey}`,
					kind: 'fill',
					originalColor: origHex,
					currentColor: currentHex,
					label: getFriendlyElementLabel(el, tag, ordinal, 'fill'),
					count: 1,
					elementIndices: [idx],
					modified: !enabled || currentHex !== origHex || hasPropOverride,
					enabled,
					originallyNone: false,
					toggleable: true,
					tagName: tag,
					groupPath,
					opacity: round2(baseOpacity),
					strokeWidth: round2(baseStrokeWidth),
					viaUse,
				viaImage,
					isClosed: closed,
				})
			} else {
				const elOverrideHex =
					elOverride && elOverride.toLowerCase() !== 'none'
						? elOverride.toUpperCase()
						: null
				const filledGlobally =
					!elOverride &&
					currentStyle.fillNoneShapes === true &&
					currentStyle.fillEnabled === true &&
					!!currentStyle.fill
				const enabled = Boolean(elOverrideHex || filledGlobally)
				const currentHex = elOverrideHex ?? (filledGlobally ? currentStyle.fill!.toUpperCase() : fallbackFillHex)

				byElement.push({
					id: `el:${elKey}`,
					kind: 'fill',
					originalColor: 'none',
					currentColor: currentHex,
					label: getFriendlyElementLabel(el, tag, ordinal, 'fill'),
					count: 1,
					elementIndices: [idx],
					modified: enabled || hasPropOverride,
					enabled,
					originallyNone: true,
					toggleable: true,
					tagName: tag,
					groupPath,
					opacity: round2(baseOpacity),
					strokeWidth: round2(baseStrokeWidth),
					viaUse,
				viaImage,
					isClosed: closed,
				})
			}
		}

		if (STROKABLE_TAGS.has(tag)) {
			const effStroke = getEffectiveOriginal(el, 'stroke')
			const origHex = resolveOriginalHex(effStroke, rootColorHex)
			const elKey = `${idx}:stroke`
			const elOverride = elementOverrides[elKey]
			const fallbackStrokeHex = (
				currentStyle.stroke && normalizeColorToHex(currentStyle.stroke)
					? currentStyle.stroke
					: '#1D1D1D'
			).toUpperCase()

			if (origHex) {
				const colorKey = `stroke:${origHex}`
				const isDisabledByEl = elOverride?.toLowerCase() === 'none'
				const isDisabledGlobal = !elOverride && currentStyle.strokeEnabled === false
				const enabled = !isDisabledByEl && !isDisabledGlobal
				const rawCurrent =
					elOverride && elOverride.toLowerCase() !== 'none'
						? elOverride
						: colorOverrides[colorKey] ??
							(currentStyle.strokeEnabled !== false ? currentStyle.stroke : undefined) ??
							origHex
				const currentHex = rawCurrent.toUpperCase()

				recordColorPart('stroke', origHex, idx, currentHex)
				byElement.push({
					id: `el:${elKey}`,
					kind: 'stroke',
					originalColor: origHex,
					currentColor: currentHex,
					label: getFriendlyElementLabel(el, tag, ordinal, 'stroke'),
					count: 1,
					elementIndices: [idx],
					modified: !enabled || currentHex !== origHex || hasPropOverride,
					enabled,
					originallyNone: false,
					toggleable: true,
					tagName: tag,
					groupPath,
					opacity: round2(baseOpacity),
					strokeWidth: round2(baseStrokeWidth),
					viaUse,
				viaImage,
					isClosed: closed,
				})
			} else {
				const elOverrideHex =
					elOverride && elOverride.toLowerCase() !== 'none'
						? elOverride.toUpperCase()
						: null
				const enabled = Boolean(elOverrideHex)
				const currentHex = elOverrideHex ?? fallbackStrokeHex

				byElement.push({
					id: `el:${elKey}`,
					kind: 'stroke',
					originalColor: 'none',
					currentColor: currentHex,
					label: getFriendlyElementLabel(el, tag, ordinal, 'stroke'),
					count: 1,
					elementIndices: [idx],
					modified: enabled || hasPropOverride,
					enabled,
					originallyNone: true,
					toggleable: true,
					tagName: tag,
					groupPath,
					opacity: round2(baseOpacity),
					strokeWidth: round2(baseStrokeWidth),
					viaUse,
				viaImage,
					isClosed: closed,
				})
			}
		}
	}

	const byColor = Array.from(colorMap.values())
	const kindCounts = new Map<SvgPaintKind, number>()
	for (const p of byColor) {
		kindCounts.set(p.kind, (kindCounts.get(p.kind) ?? 0) + 1)
	}
	const kindSeen = new Map<SvgPaintKind, number>()
	for (const p of byColor) {
		if ((kindCounts.get(p.kind) ?? 0) > 1) {
			const n = (kindSeen.get(p.kind) ?? 0) + 1
			kindSeen.set(p.kind, n)
			p.label = `${p.label} ${n}`
		}
	}

	return { byColor, byElement }
}

/**
 * Render a transient hover-highlight data URL that keeps the target element indices at full
 * brightness and softly dims the rest of the SVG. Never modifies stored SVG assets or undo history.
 */
export function renderSvgHighlightPreview(
	originalSvg: string,
	options: SvgRecolorOptions,
	highlightElementIndices: number[]
): string | null {
	const recolored = recolorSvgMarkup(originalSvg, options)
	const parsed = parseSvgDocument(recolored)
	if (!parsed) return null
	const { root } = parsed
	const highlighted = new Set(highlightElementIndices)
	const allElements = [root, ...Array.from(root.querySelectorAll('*'))]

	for (let idx = 0; idx < allElements.length; idx++) {
		const el = allElements[idx]
		if (isInsideExcludedDefinition(el) || el.closest('defs, symbol')) continue
		const tag = el.tagName.toLowerCase()
		if (!(FILLABLE_TAGS.has(tag) || STROKABLE_TAGS.has(tag))) continue
		if (!highlighted.has(idx)) {
			el.setAttribute('opacity', '0.16')
		}
	}

	return encodeSvgDataUrl(new XMLSerializer().serializeToString(root))
}

/**
 * Dynamically recolor ANY SVG markup string while preserving:
 * - viewBox, width, height, preserveAspectRatio, paths, and transforms
 * - intentional `none` / `transparent` values (so cutouts & stroke-only icons stay intact)
 * - `<mask>` and `<clipPath>` luminance definitions (so cutouts never break)
 * Supports per-element overrides (`elementOverrides`), per-color overrides (`colorOverrides`),
 * and global fill/stroke overrides with precedence: element > color > global > original.
 */
export function recolorSvgMarkup(originalSvg: string, options: SvgRecolorOptions): string {
	const parsed = parseSvgDocument(originalSvg)
	if (!parsed) return originalSvg

	const { root } = parsed
	sanitizeSvgElement(root)
	inlineEmbeddedSvgImages(root)
	inlineLocalUseElements(root)

	const rootColorHex = normalizeColorToHex(root.getAttribute('color')) ?? '#000000'
	const colorOverrides = options.colorOverrides ?? {}
	const elementOverrides = options.elementOverrides ?? {}
	const elementPropsOverrides = options.elementProps ?? {}
	const hasAnyColorOverride = Object.keys(colorOverrides).length > 0
	const hasAnyElementOverride = Object.keys(elementOverrides).length > 0

	const resolveColorForDecl = (
		kind: SvgPaintKind,
		rawValue: string,
		elIndex?: number
	): string | null => {
		if (isInheritLike(rawValue) || isNoneOrTransparent(rawValue) || isUrlPaint(rawValue)) {
			return null
		}
		if (kind === 'fill' && options.fillEnabled === false) return 'none'
		if (kind === 'stroke' && options.strokeEnabled === false) return 'none'

		if (elIndex !== undefined) {
			const elOverride = elementOverrides[`${elIndex}:${kind}`]
			if (elOverride) return elOverride
		}

		const origHex = resolveOriginalHex(rawValue, rootColorHex)
		if (origHex) {
			const colorOverride = colorOverrides[`${kind}:${origHex}`]
			if (colorOverride) return colorOverride
		}

		if (kind === 'fill' && options.fill !== undefined) return options.fill
		if (kind === 'stroke' && options.stroke !== undefined) return options.stroke
		if (kind === 'stop') {
			if (options.fill !== undefined && options.fillEnabled !== false) return options.fill
			if (options.stroke !== undefined && options.strokeEnabled !== false) return options.stroke
		}
		return null
	}

	const elementIndexMap = new WeakMap<Element, number>()
	const allElements = [root, ...Array.from(root.querySelectorAll('*'))]
	for (let idx = 0; idx < allElements.length; idx++) {
		elementIndexMap.set(allElements[idx], idx)
	}

	// Record elements that receive an explicit fill/stroke from `<style>` rules BEFORE rewriting,
	// so we don't mistakenly treat a CSS-styled element as having an implicit default black fill.
	const hasCssFillRule = new WeakSet<Element>()
	const hasCssStrokeRule = new WeakSet<Element>()
	const hasCssFillOpacityRule = new WeakSet<Element>()
	const hasCssStrokeOpacityRule = new WeakSet<Element>()
	const hasCssOpacityRule = new WeakSet<Element>()
	const hasCssStrokeWidthRule = new WeakSet<Element>()
	const cssFillIsNone = new WeakSet<Element>()
	const cssStrokeIsNone = new WeakSet<Element>()
	const cssFillOriginal = new WeakMap<Element, string>()
	const cssStrokeOriginal = new WeakMap<Element, string>()
	const shouldFillNoneShapes =
		options.fillNoneShapes === true && options.fillEnabled === true && options.fill !== undefined

	// 1. Rewrite inline `<style>` tags
	for (const styleEl of Array.from(root.querySelectorAll('style'))) {
		const originalCss = styleEl.textContent ?? ''
		const rewrittenCss = transformCssText(originalCss, (selector, decls) => {
			const matched = safeQuerySelectorAll(root, selector)
			return decls.map((decl) => {
				if (decl.prop === 'fill') {
					for (const el of matched) {
						hasCssFillRule.add(el)
						cssFillOriginal.set(el, decl.value)
						if (isNoneOrTransparent(decl.value)) cssFillIsNone.add(el)
					}
					const next = resolveColorForDecl('fill', decl.value)
					if (next !== null && next !== decl.value) {
						return { prop: decl.prop, value: next, important: false }
					}
					const dropImportant =
						(shouldFillNoneShapes && isNoneOrTransparent(decl.value)) ||
						(hasAnyElementOverride &&
							matched.some((el) => elementOverrides[`${elementIndexMap.get(el)}:fill`] !== undefined))
					if (dropImportant) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'stroke') {
					for (const el of matched) {
						hasCssStrokeRule.add(el)
						cssStrokeOriginal.set(el, decl.value)
						if (isNoneOrTransparent(decl.value)) cssStrokeIsNone.add(el)
					}
					const next = resolveColorForDecl('stroke', decl.value)
					if (next !== null && next !== decl.value) {
						return { prop: decl.prop, value: next, important: false }
					}
					if (
						hasAnyElementOverride &&
						matched.some((el) => elementOverrides[`${elementIndexMap.get(el)}:stroke`] !== undefined)
					) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'fill-opacity') {
					for (const el of matched) hasCssFillOpacityRule.add(el)
					if (options.fillOpacity !== undefined) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'stroke-opacity') {
					for (const el of matched) hasCssStrokeOpacityRule.add(el)
					if (options.strokeOpacity !== undefined) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'opacity') {
					for (const el of matched) hasCssOpacityRule.add(el)
					if (matched.some((el) => elementPropsOverrides[String(elementIndexMap.get(el))]?.opacity !== undefined)) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'stroke-width') {
					for (const el of matched) hasCssStrokeWidthRule.add(el)
					if (matched.some((el) => elementPropsOverrides[String(elementIndexMap.get(el))]?.strokeWidth !== undefined)) {
						return { prop: decl.prop, value: decl.value, important: false }
					}
					return decl
				}
				if (decl.prop === 'stop-color') {
					const next = resolveColorForDecl('stop', decl.value)
					if (next !== null && next !== decl.value) {
						return { prop: decl.prop, value: next, important: false }
					}
					return decl
				}

				const next = rewritePaintValue(decl.prop, decl.value, options)
				if (next !== null && next !== decl.value) {
					return { prop: decl.prop, value: next, important: false }
				}
				return decl
			})
		})
		styleEl.textContent = rewrittenCss
	}

	// Track inherited fill/stroke state down the tree so implicit default fill works accurately
	// while respecting ancestor `fill="none"` / `stroke="none"`.
	const walk = (
		el: Element,
		inheritedFill: string | null,
		inheritedStroke: string | null,
		origInheritedFill: string | null,
		origInheritedStroke: string | null
	) => {
		const tag = el.tagName.toLowerCase()
		const elIndex = elementIndexMap.get(el)

		// Never recolor inside <mask>, <clipPath>, or <filter> — they rely on luminance values
		if (tag === 'mask' || tag === 'clippath' || tag === 'filter') return

		// Rewrite inline style="..." declarations
		const inlineStyleRaw = el.getAttribute('style')
		let inlineFill: string | null = null
		let inlineStroke: string | null = null
		let origInlineFill: string | null = null
		let origInlineStroke: string | null = null

		if (inlineStyleRaw) {
			const decls = parseDeclarations(inlineStyleRaw)
			let changed = false
			const updated = decls.map((decl) => {
				if (decl.prop === 'fill') {
					origInlineFill = decl.value
					inlineFill = decl.value
					const next = resolveColorForDecl('fill', decl.value, elIndex)
					if (next !== null && next !== decl.value) {
						changed = true
						inlineFill = next
						return { prop: decl.prop, value: next, important: false }
					}
					return decl
				}
				if (decl.prop === 'stroke') {
					origInlineStroke = decl.value
					inlineStroke = decl.value
					const next = resolveColorForDecl('stroke', decl.value, elIndex)
					if (next !== null && next !== decl.value) {
						changed = true
						inlineStroke = next
						return { prop: decl.prop, value: next, important: false }
					}
					return decl
				}
				if (decl.prop === 'stop-color') {
					const next = resolveColorForDecl('stop', decl.value, elIndex)
					if (next !== null && next !== decl.value) {
						changed = true
						return { prop: decl.prop, value: next, important: false }
					}
					return decl
				}

				const next = rewritePaintValue(decl.prop, decl.value, options, {
					inGradientStop: tag === 'stop',
				})
				if (next !== null && next !== decl.value) {
					changed = true
					return { prop: decl.prop, value: next, important: false }
				}
				return decl
			})
			if (changed) {
				el.setAttribute('style', serializeDeclarations(updated))
			}
		}

		// Handle root <svg> `color` attribute ONLY when using global fill/stroke overrides
		if (tag === 'svg' && !hasAnyColorOverride && !hasAnyElementOverride) {
			const hasExplicitFillChange = options.fill !== undefined && options.fillEnabled !== false
			const hasExplicitStrokeChange = options.stroke !== undefined && options.strokeEnabled !== false
			if (hasExplicitFillChange && hasExplicitStrokeChange) {
				el.setAttribute('color', options.fill!)
			} else if (hasExplicitStrokeChange && !hasExplicitFillChange && !el.getAttribute('fill')) {
				el.setAttribute('color', options.stroke!)
			} else if (hasExplicitFillChange && !hasExplicitStrokeChange && !el.getAttribute('stroke')) {
				el.setAttribute('color', options.fill!)
			}
		}

		// Handle gradient <stop> elements
		if (tag === 'stop') {
			const stopAttr = el.getAttribute('stop-color')
			if (stopAttr && !isNoneOrTransparent(stopAttr)) {
				const next = resolveColorForDecl('stop', stopAttr, elIndex)
				if (next) el.setAttribute('stop-color', next)
			} else if (elIndex !== undefined && elementOverrides[`${elIndex}:stop`]) {
				setInlineStyleProperty(el, 'stop-color', elementOverrides[`${elIndex}:stop`])
			}
			return
		}

		// Rewrite presentation attributes on paintable elements
		const attrFill = el.getAttribute('fill')
		const attrStroke = el.getAttribute('stroke')
		const attrColor = el.getAttribute('color')

		if (PAINT_TAGS.has(tag)) {
			if (attrColor && !isNoneOrTransparent(attrColor) && !hasAnyColorOverride && !hasAnyElementOverride) {
				const next = rewritePaintValue('color', attrColor, options)
				if (next) el.setAttribute('color', next)
			}

			if (attrFill !== null) {
				const next = resolveColorForDecl('fill', attrFill, elIndex)
				if (next !== null) el.setAttribute('fill', next)
			}

			if (attrStroke !== null) {
				const next = resolveColorForDecl('stroke', attrStroke, elIndex)
				if (next !== null) el.setAttribute('stroke', next)
			}

			const origEffectiveFill =
				origInlineFill ?? cssFillOriginal.get(el) ?? attrFill ?? origInheritedFill
			const origEffectiveStroke =
				origInlineStroke ?? cssStrokeOriginal.get(el) ?? attrStroke ?? origInheritedStroke

			// Determine effective fill/stroke for this element
			const effectiveFill =
				inlineFill ??
				(hasCssFillRule.has(el) ? (cssFillIsNone.has(el) ? 'none' : 'css-paint') : null) ??
				attrFill ??
				inheritedFill

			const effectiveStroke =
				inlineStroke ??
				(hasCssStrokeRule.has(el) ? (cssStrokeIsNone.has(el) ? 'none' : 'css-paint') : null) ??
				attrStroke ??
				inheritedStroke

			// Implicit SVG default fill: shapes with no fill defined anywhere default to black
			const isFillable = FILLABLE_TAGS.has(tag)
			const fillIsImplicitDefault = isFillable && (effectiveFill === null || effectiveFill === '')
			const isRenderedShape = isFillable || STROKABLE_TAGS.has(tag)
			const elFillOverride =
				isRenderedShape && elIndex !== undefined ? elementOverrides[`${elIndex}:fill`] : undefined
			const elStrokeOverride =
				isRenderedShape && elIndex !== undefined ? elementOverrides[`${elIndex}:stroke`] : undefined
			let forcedSolidFill = false
			let forcedSolidStroke = false

			if (fillIsImplicitDefault && !el.closest('defs, symbol')) {
				if (options.fillEnabled === false) {
					el.setAttribute('fill', 'none')
				} else {
					const implicitTarget =
						elFillOverride ??
						colorOverrides['fill:#000000'] ??
						options.fill
					if (implicitTarget) {
						el.setAttribute('fill', implicitTarget)
						if (implicitTarget.toLowerCase() !== 'none') forcedSolidFill = true
					}
				}
			}

			// Global solid interior fill when user explicitly enabled Fill on originally `none`/`transparent` shapes
			if (
				!elFillOverride &&
				isFillable &&
				!el.closest('defs, symbol') &&
				shouldFillNoneShapes &&
				options.fill &&
				(effectiveFill === null || effectiveFill === '' || isNoneOrTransparent(effectiveFill))
			) {
				el.setAttribute('fill', options.fill)
				if (hasCssFillRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'fill')) {
					setInlineStyleProperty(el, 'fill', options.fill)
				}
				forcedSolidFill = true
			}

			// Apply direct per-element fill override (supports both solid hex colors and 'none')
			if (elFillOverride) {
				const target = elFillOverride.toLowerCase() === 'none' ? 'none' : elFillOverride
				el.setAttribute('fill', target)
				if (hasCssFillRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'fill')) {
					setInlineStyleProperty(el, 'fill', target)
				}
				forcedSolidFill = target !== 'none'
			} else if (
				isFillable &&
				!el.closest('defs, symbol') &&
				origEffectiveFill &&
				!isNoneOrTransparent(origEffectiveFill) &&
				!isUrlPaint(origEffectiveFill)
			) {
				const origFillHex = resolveOriginalHex(origEffectiveFill, rootColorHex)
				const colorTarget = origFillHex ? colorOverrides[`fill:${origFillHex}`] : undefined
				if (colorTarget && !attrFill && !origInlineFill && !hasCssFillRule.has(el)) {
					el.setAttribute('fill', colorTarget)
				}
			}

			// Apply direct per-element stroke override (supports both solid hex colors and 'none')
			if (elStrokeOverride) {
				const target = elStrokeOverride.toLowerCase() === 'none' ? 'none' : elStrokeOverride
				el.setAttribute('stroke', target)
				if (hasCssStrokeRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke')) {
					setInlineStyleProperty(el, 'stroke', target)
				}
				forcedSolidStroke = target !== 'none'
			} else if (
				STROKABLE_TAGS.has(tag) &&
				!el.closest('defs, symbol') &&
				origEffectiveStroke &&
				!isNoneOrTransparent(origEffectiveStroke) &&
				!isUrlPaint(origEffectiveStroke)
			) {
				const origStrokeHex = resolveOriginalHex(origEffectiveStroke, rootColorHex)
				const colorTarget = origStrokeHex ? colorOverrides[`stroke:${origStrokeHex}`] : undefined
				if (colorTarget && !attrStroke && !origInlineStroke && !hasCssStrokeRule.has(el)) {
					el.setAttribute('stroke', colorTarget)
				}
			}

			// Apply opacity / width / linecap / linejoin to elements that actually paint fill/stroke
			const elFillExplicitlyNone = elFillOverride?.toLowerCase() === 'none'
			const elStrokeExplicitlyNone = elStrokeOverride?.toLowerCase() === 'none'

			const hasVisibleFill =
				!elFillExplicitlyNone &&
				(forcedSolidFill ||
					(fillIsImplicitDefault && options.fillEnabled !== false && options.fill !== undefined) ||
					(effectiveFill !== null &&
						effectiveFill !== '' &&
						!isNoneOrTransparent(effectiveFill) &&
						!isInheritLike(effectiveFill)))

			const hasVisibleStroke =
				!elStrokeExplicitlyNone &&
				(forcedSolidStroke ||
					(effectiveStroke !== null &&
						effectiveStroke !== '' &&
						!isNoneOrTransparent(effectiveStroke) &&
						!isInheritLike(effectiveStroke)))

			const canApplyFillOpacity =
				options.fillOpacity !== undefined &&
				(forcedSolidFill || options.fillEnabled !== false)

			if (isFillable && hasVisibleFill && canApplyFillOpacity) {
				const opacityVal = String(round2(clamp01(options.fillOpacity!)))
				el.setAttribute('fill-opacity', opacityVal)
				if (hasCssFillOpacityRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'fill-opacity')) {
					setInlineStyleProperty(el, 'fill-opacity', opacityVal)
				}
			} else if (attrFill && !isNoneOrTransparent(attrFill) && !elFillExplicitlyNone && canApplyFillOpacity) {
				const opacityVal = String(round2(clamp01(options.fillOpacity!)))
				el.setAttribute('fill-opacity', opacityVal)
				if (hasCssFillOpacityRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'fill-opacity')) {
					setInlineStyleProperty(el, 'fill-opacity', opacityVal)
				}
			}

			const canApplyStrokeProps = forcedSolidStroke || options.strokeEnabled !== false

			if (STROKABLE_TAGS.has(tag) && hasVisibleStroke && canApplyStrokeProps) {
				if (options.strokeOpacity !== undefined) {
					const opacityVal = String(round2(clamp01(options.strokeOpacity)))
					el.setAttribute('stroke-opacity', opacityVal)
					if (hasCssStrokeOpacityRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke-opacity')) {
						setInlineStyleProperty(el, 'stroke-opacity', opacityVal)
					}
				}
				if (options.strokeWidth !== undefined) {
					const swVal = String(round2(options.strokeWidth))
					el.setAttribute('stroke-width', swVal)
					if (hasCssStrokeWidthRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke-width')) {
						setInlineStyleProperty(el, 'stroke-width', swVal)
					}
				}
				if (options.strokeLinecap !== undefined) {
					el.setAttribute('stroke-linecap', options.strokeLinecap)
				}
				if (options.strokeLinejoin !== undefined) {
					el.setAttribute('stroke-linejoin', options.strokeLinejoin)
				}
			} else if (attrStroke && !isNoneOrTransparent(attrStroke) && !elStrokeExplicitlyNone && canApplyStrokeProps) {
				if (options.strokeOpacity !== undefined) {
					const opacityVal = String(round2(clamp01(options.strokeOpacity)))
					el.setAttribute('stroke-opacity', opacityVal)
					if (hasCssStrokeOpacityRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke-opacity')) {
						setInlineStyleProperty(el, 'stroke-opacity', opacityVal)
					}
				}
				if (options.strokeWidth !== undefined) {
					const swVal = String(round2(options.strokeWidth))
					el.setAttribute('stroke-width', swVal)
					if (hasCssStrokeWidthRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke-width')) {
						setInlineStyleProperty(el, 'stroke-width', swVal)
					}
				}
				if (options.strokeLinecap !== undefined) {
					el.setAttribute('stroke-linecap', options.strokeLinecap)
				}
				if (options.strokeLinejoin !== undefined) {
					el.setAttribute('stroke-linejoin', options.strokeLinejoin)
				}
			}

			// Apply direct per-element opacity / stroke-width overrides
			const elPropOverride = elIndex !== undefined ? elementPropsOverrides[String(elIndex)] : undefined
			if (elPropOverride) {
				if (elPropOverride.opacity !== undefined) {
					const opVal = String(round2(clamp01(elPropOverride.opacity)))
					el.setAttribute('opacity', opVal)
					if (hasCssOpacityRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'opacity')) {
						setInlineStyleProperty(el, 'opacity', opVal)
					}
				}
				if (elPropOverride.strokeWidth !== undefined && STROKABLE_TAGS.has(tag)) {
					const swVal = String(round2(Math.max(0.25, elPropOverride.strokeWidth)))
					el.setAttribute('stroke-width', swVal)
					if (hasCssStrokeWidthRule.has(el) || hasInlineStyleProp(inlineStyleRaw, 'stroke-width')) {
						setInlineStyleProperty(el, 'stroke-width', swVal)
					}
				}
			}

			const nextInheritedFill =
				inlineFill ?? (hasCssFillRule.has(el) ? (cssFillIsNone.has(el) ? 'none' : 'css-paint') : null) ?? attrFill ?? inheritedFill
			const nextInheritedStroke =
				inlineStroke ??
				(hasCssStrokeRule.has(el) ? (cssStrokeIsNone.has(el) ? 'none' : 'css-paint') : null) ??
				attrStroke ??
				inheritedStroke
			const nextOrigInheritedFill =
				origInlineFill ?? cssFillOriginal.get(el) ?? attrFill ?? origInheritedFill
			const nextOrigInheritedStroke =
				origInlineStroke ?? cssStrokeOriginal.get(el) ?? attrStroke ?? origInheritedStroke

			for (const child of Array.from(el.children)) {
				walk(child, nextInheritedFill, nextInheritedStroke, nextOrigInheritedFill, nextOrigInheritedStroke)
			}
			return
		}

		for (const child of Array.from(el.children)) {
			walk(child, inheritedFill, inheritedStroke, origInheritedFill, origInheritedStroke)
		}
	}

	walk(root, null, null, null, null)

	return new XMLSerializer().serializeToString(root)
}

/**
 * Count how many shapes across all pages reference the given assetId.
 */
function getAssetReferenceCounts(editor: Editor): Map<TLAssetId, number> {
	const counts = new Map<TLAssetId, number>()
	for (const page of editor.getPages()) {
		for (const id of editor.getPageShapeIds(page.id)) {
			const shape = editor.getShape(id)
			if (shape && shape.type === 'image') {
				const assetId = (shape as TLImageShape).props.assetId
				if (assetId) {
					counts.set(assetId, (counts.get(assetId) ?? 0) + 1)
				}
			}
		}
	}
	return counts
}

/**
 * Update the SVG asset(s) backing the provided `TLImageShape`s with new recoloring options.
 * Automatically clones shared assets so duplicated shapes can be colored independently,
 * and stores `originalSvg` + `svgStyle` in `asset.meta` so saved files stay fully editable.
 */
export async function applyRecolorToSvgImageShapes(
	editor: Editor,
	shapes: TLImageShape[],
	patch: Partial<SvgRecolorOptions>,
	opts?: {
		reset?: boolean
		removeColorKey?: string
		removeElementKey?: string
		removeElementKeys?: string[]
		removeElementPropsKey?: string
		clearChannelOverrides?: 'fill' | 'stroke'
	}
) {
	if (shapes.length === 0) return

	const refCounts = getAssetReferenceCounts(editor)
	const selectedCountByAsset = new Map<TLAssetId, number>()
	for (const shape of shapes) {
		const id = shape.props.assetId
		if (id) selectedCountByAsset.set(id, (selectedCountByAsset.get(id) ?? 0) + 1)
	}

	// Group selected shapes by their assetId so each shared asset is cloned/updated once
	const shapesByAsset = new Map<TLAssetId, TLImageShape[]>()
	for (const shape of shapes) {
		const id = shape.props.assetId
		if (!id) continue
		const list = shapesByAsset.get(id) ?? []
		list.push(shape)
		shapesByAsset.set(id, list)
	}

	for (const [assetId, groupShapes] of shapesByAsset.entries()) {
		const initialAsset = editor.getAsset(assetId)
		if (!initialAsset || initialAsset.type !== 'image' || !isSvgImageAsset(initialAsset)) continue

		const originalSvg =
			getOriginalSvgForAssetSync(initialAsset) ?? (await getOriginalSvgForAsset(initialAsset))
		if (!originalSvg) continue

		// Re-read the latest asset record after any async fetch so concurrent updates never clobber meta
		const asset = editor.getAsset(assetId)
		if (!asset || asset.type !== 'image' || !isSvgImageAsset(asset)) continue

		const meta = (asset.meta ?? {}) as Record<string, unknown>
		const prevStyle = (meta.svgStyle as SvgRecolorOptions | undefined) ?? {}

		let nextStyle: SvgRecolorOptions
		if (opts?.reset) {
			nextStyle = {}
		} else {
			const nextColorOverrides: Record<string, string> = {
				...(prevStyle.colorOverrides ?? {}),
				...(patch.colorOverrides ?? {}),
			}
			const nextElementOverrides: Record<string, string> = {
				...(prevStyle.elementOverrides ?? {}),
				...(patch.elementOverrides ?? {}),
			}
			const nextElementProps: Record<string, { opacity?: number; strokeWidth?: number }> = {
				...(prevStyle.elementProps ?? {}),
			}
			if (patch.elementProps) {
				for (const [k, val] of Object.entries(patch.elementProps)) {
					nextElementProps[k] = { ...(nextElementProps[k] ?? {}), ...val }
				}
			}

			if (opts?.removeColorKey) delete nextColorOverrides[opts.removeColorKey]
			if (opts?.removeElementKey) delete nextElementOverrides[opts.removeElementKey]
			if (opts?.removeElementKeys) {
				for (const k of opts.removeElementKeys) {
					delete nextElementOverrides[k]
				}
			}
			if (opts?.removeElementPropsKey) delete nextElementProps[opts.removeElementPropsKey]

			if (opts?.clearChannelOverrides) {
				const ch = opts.clearChannelOverrides
				for (const k of Object.keys(nextColorOverrides)) {
					if (k.startsWith(`${ch}:`) || (ch === 'fill' && k.startsWith('stop:'))) {
						delete nextColorOverrides[k]
					}
				}
				for (const k of Object.keys(nextElementOverrides)) {
					if (k.endsWith(`:${ch}`) || (ch === 'fill' && k.endsWith(':stop'))) {
						delete nextElementOverrides[k]
					}
				}
			}

			nextStyle = {
				...prevStyle,
				...patch,
			}
			if (Object.keys(nextColorOverrides).length > 0) {
				nextStyle.colorOverrides = nextColorOverrides
			} else {
				delete nextStyle.colorOverrides
			}
			if (Object.keys(nextElementOverrides).length > 0) {
				nextStyle.elementOverrides = nextElementOverrides
			} else {
				delete nextStyle.elementOverrides
			}
			if (Object.keys(nextElementProps).length > 0) {
				nextStyle.elementProps = nextElementProps
			} else {
				delete nextStyle.elementProps
			}
		}

		const recoloredSvg = opts?.reset
			? ensureSvgXmlns(originalSvg)
			: recolorSvgMarkup(originalSvg, nextStyle)
		const newSrc = encodeSvgDataUrl(recoloredSvg)

		const totalRefs = refCounts.get(assetId) ?? 0
		const selectedRefs = selectedCountByAsset.get(assetId) ?? 0
		const isSharedWithUnselected = totalRefs > selectedRefs

		const nextMeta: JsonObject = {
			...meta,
			originalSvg,
			svgStyle: nextStyle as unknown as JsonObject,
		}

		if (isSharedWithUnselected) {
			const newAssetId = AssetRecordType.createId()
			const clonedAsset: TLImageAsset = {
				...asset,
				id: newAssetId,
				props: {
					...asset.props,
					src: newSrc,
					mimeType: 'image/svg+xml',
				},
				meta: nextMeta,
			}
			cacheOriginalSvg(newAssetId, originalSvg)
			editor.run(() => {
				editor.createAssets([clonedAsset])
				editor.updateShapes(
					groupShapes.map((s) => ({
						id: s.id,
						type: 'image' as const,
						props: { assetId: newAssetId },
					}))
				)
			})
		} else {
			editor.updateAssets([
				{
					...asset,
					props: {
						...asset.props,
						src: newSrc,
						mimeType: 'image/svg+xml',
					},
					meta: nextMeta,
				},
			])
		}
	}
}

/**
 * Shared SVG normalization and insertion pipeline used by file imports, drag-and-drop,
 * clipboard paste, and the built-in Icon Library.
 * Creates an editable `TLImageShape` storing `originalSvg` + `svgStyle` in `asset.meta`
 * so the `Éléments` tab, `Couleurs` tab, and Paint Bucket tool work immediately.
 */
export function createEditableSvgImageShape(
	editor: Editor,
	svgText: string,
	opts?: {
		point?: { x: number; y: number }
		name?: string
		minDisplaySize?: number
	}
): boolean {
	const normalized = ensureSvgXmlns(svgText)
	const parsed = new DOMParser().parseFromString(normalized, 'image/svg+xml')
	const root = parsed.documentElement
	if (!root || parsed.querySelector('parsererror') || root.tagName.toLowerCase() !== 'svg') {
		return false
	}
	sanitizeSvgElement(root)

	const rawW = (root.getAttribute('width') ?? '').trim()
	const rawH = (root.getAttribute('height') ?? '').trim()
	let width = rawW && !rawW.endsWith('%') ? parseFloat(rawW) : NaN
	let height = rawH && !rawH.endsWith('%') ? parseFloat(rawH) : NaN

	const viewBoxAttr = root.getAttribute('viewBox')
	if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) && viewBoxAttr) {
		const parts = viewBoxAttr.trim().split(/[\s,]+/).map(Number)
		if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
			width = parts[2]
			height = parts[3]
		}
	}
	if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) {
		width = 200
		height = 200
	}

	if (opts?.minDisplaySize && Math.max(width, height) < opts.minDisplaySize) {
		const scale = opts.minDisplaySize / Math.max(width, height)
		width = round2(width * scale)
		height = round2(height * scale)
	}

	const serialized = new XMLSerializer().serializeToString(root)
	const src = encodeSvgDataUrl(serialized)
	const assetId = AssetRecordType.createId()
	const shapeId = createShapeId()
	const center = opts?.point ?? editor.getViewportPageBounds().center

	cacheOriginalSvg(assetId, serialized)

	editor.markHistoryStoppingPoint('import-svg-image')
	editor.run(() => {
		editor.createAssets([
			{
				id: assetId,
				type: 'image',
				typeName: 'asset',
				props: {
					name: opts?.name ?? 'imported.svg',
					src,
					w: width,
					h: height,
					mimeType: 'image/svg+xml',
					isAnimated: false,
				},
				meta: {
					originalSvg: serialized,
					svgStyle: {},
				},
			},
		])
		editor.createShape({
			id: shapeId,
			type: 'image',
			x: center.x - width / 2,
			y: center.y - height / 2,
			props: {
				assetId,
				w: width,
				h: height,
			},
		})
		editor.select(shapeId)
	})
	return true
}
