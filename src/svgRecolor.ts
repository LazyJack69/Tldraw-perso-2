import {
	AssetRecordType,
	type Editor,
	type JsonObject,
	type TLAssetId,
	type TLImageAsset,
	type TLImageShape,
	type TLShape,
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

/**
 * Dynamically recolor ANY SVG markup string while preserving:
 * - viewBox, width, height, preserveAspectRatio, paths, and transforms
 * - intentional `none` / `transparent` values (so cutouts & stroke-only icons stay intact)
 * - `<mask>` and `<clipPath>` luminance definitions (so cutouts never break)
 */
export function recolorSvgMarkup(originalSvg: string, options: SvgRecolorOptions): string {
	const parsed = parseSvgDocument(originalSvg)
	if (!parsed) return originalSvg

	const { root } = parsed
	sanitizeSvgElement(root)

	// Record elements that receive an explicit fill/stroke from `<style>` rules BEFORE rewriting,
	// so we don't mistakenly treat a CSS-styled element as having an implicit default black fill.
	const hasCssFillRule = new WeakSet<Element>()
	const hasCssStrokeRule = new WeakSet<Element>()
	const cssFillIsNone = new WeakSet<Element>()
	const cssStrokeIsNone = new WeakSet<Element>()

	// 1. Rewrite inline `<style>` tags
	for (const styleEl of Array.from(root.querySelectorAll('style'))) {
		const originalCss = styleEl.textContent ?? ''
		const rewrittenCss = transformCssText(originalCss, (selector, decls) => {
			const matched = safeQuerySelectorAll(root, selector)
			return decls.map((decl) => {
				if (decl.prop === 'fill') {
					for (const el of matched) {
						hasCssFillRule.add(el)
						if (isNoneOrTransparent(decl.value)) cssFillIsNone.add(el)
					}
				} else if (decl.prop === 'stroke') {
					for (const el of matched) {
						hasCssStrokeRule.add(el)
						if (isNoneOrTransparent(decl.value)) cssStrokeIsNone.add(el)
					}
				}

				const next = rewritePaintValue(decl.prop, decl.value, options)
				if (next !== null && next !== decl.value) {
					// Drop !important on rewritten paint rules so nothing fights the user's choice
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
		inheritedStroke: string | null
	) => {
		const tag = el.tagName.toLowerCase()

		// Never recolor inside <mask>, <clipPath>, or <filter> — they rely on luminance values
		if (tag === 'mask' || tag === 'clippath' || tag === 'filter') return

		// Rewrite inline style="..." declarations
		const inlineStyleRaw = el.getAttribute('style')
		let inlineFill: string | null = null
		let inlineStroke: string | null = null

		if (inlineStyleRaw) {
			const decls = parseDeclarations(inlineStyleRaw)
			let changed = false
			const updated = decls.map((decl) => {
				if (decl.prop === 'fill') inlineFill = decl.value
				if (decl.prop === 'stroke') inlineStroke = decl.value

				const next = rewritePaintValue(decl.prop, decl.value, options, {
					inGradientStop: tag === 'stop',
				})
				if (next !== null && next !== decl.value) {
					changed = true
					if (decl.prop === 'fill') inlineFill = next
					if (decl.prop === 'stroke') inlineStroke = next
					return { prop: decl.prop, value: next, important: false }
				}
				return decl
			})
			if (changed) {
				el.setAttribute('style', serializeDeclarations(updated))
			}
		}

		// Handle root <svg> `color` attribute so `currentColor` references resolve cleanly
		if (tag === 'svg') {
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
				const next = rewritePaintValue('stop-color', stopAttr, options, { inGradientStop: true })
				if (next) el.setAttribute('stop-color', next)
			}
			return
		}

		// Rewrite presentation attributes on paintable elements
		const attrFill = el.getAttribute('fill')
		const attrStroke = el.getAttribute('stroke')
		const attrColor = el.getAttribute('color')

		if (PAINT_TAGS.has(tag)) {
			if (attrColor && !isNoneOrTransparent(attrColor)) {
				const next = rewritePaintValue('color', attrColor, options)
				if (next) el.setAttribute('color', next)
			}

			if (attrFill !== null) {
				const next = rewritePaintValue('fill', attrFill, options)
				if (next !== null) el.setAttribute('fill', next)
			}

			if (attrStroke !== null) {
				const next = rewritePaintValue('stroke', attrStroke, options)
				if (next !== null) el.setAttribute('stroke', next)
			}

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
			if (fillIsImplicitDefault && !el.closest('defs, symbol')) {
				if (options.fillEnabled === false) {
					el.setAttribute('fill', 'none')
				} else if (options.fill !== undefined) {
					el.setAttribute('fill', options.fill)
				}
			}

			// Apply opacity / width / linecap / linejoin to elements that actually paint fill/stroke
			const hasVisibleFill =
				(fillIsImplicitDefault && options.fillEnabled !== false && options.fill !== undefined) ||
				(effectiveFill !== null &&
					effectiveFill !== '' &&
					!isNoneOrTransparent(effectiveFill) &&
					!isInheritLike(effectiveFill))

			const hasVisibleStroke =
				effectiveStroke !== null &&
				effectiveStroke !== '' &&
				!isNoneOrTransparent(effectiveStroke) &&
				!isInheritLike(effectiveStroke)

			if (isFillable && hasVisibleFill && options.fillOpacity !== undefined && options.fillEnabled !== false) {
				el.setAttribute('fill-opacity', String(round2(clamp01(options.fillOpacity))))
			} else if (attrFill && !isNoneOrTransparent(attrFill) && options.fillOpacity !== undefined && options.fillEnabled !== false) {
				el.setAttribute('fill-opacity', String(round2(clamp01(options.fillOpacity))))
			}

			if (STROKABLE_TAGS.has(tag) && hasVisibleStroke && options.strokeEnabled !== false) {
				if (options.strokeOpacity !== undefined) {
					el.setAttribute('stroke-opacity', String(round2(clamp01(options.strokeOpacity))))
				}
				if (options.strokeWidth !== undefined) {
					el.setAttribute('stroke-width', String(round2(options.strokeWidth)))
				}
				if (options.strokeLinecap !== undefined) {
					el.setAttribute('stroke-linecap', options.strokeLinecap)
				}
				if (options.strokeLinejoin !== undefined) {
					el.setAttribute('stroke-linejoin', options.strokeLinejoin)
				}
			} else if (attrStroke && !isNoneOrTransparent(attrStroke) && options.strokeEnabled !== false) {
				if (options.strokeOpacity !== undefined) {
					el.setAttribute('stroke-opacity', String(round2(clamp01(options.strokeOpacity))))
				}
				if (options.strokeWidth !== undefined) {
					el.setAttribute('stroke-width', String(round2(options.strokeWidth)))
				}
				if (options.strokeLinecap !== undefined) {
					el.setAttribute('stroke-linecap', options.strokeLinecap)
				}
				if (options.strokeLinejoin !== undefined) {
					el.setAttribute('stroke-linejoin', options.strokeLinejoin)
				}
			}

			const nextInheritedFill =
				inlineFill ?? (hasCssFillRule.has(el) ? (cssFillIsNone.has(el) ? 'none' : 'css-paint') : null) ?? attrFill ?? inheritedFill
			const nextInheritedStroke =
				inlineStroke ??
				(hasCssStrokeRule.has(el) ? (cssStrokeIsNone.has(el) ? 'none' : 'css-paint') : null) ??
				attrStroke ??
				inheritedStroke

			for (const child of Array.from(el.children)) {
				walk(child, nextInheritedFill, nextInheritedStroke)
			}
			return
		}

		for (const child of Array.from(el.children)) {
			walk(child, inheritedFill, inheritedStroke)
		}
	}

	walk(root, null, null)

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
	opts?: { reset?: boolean }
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
		const nextStyle: SvgRecolorOptions = opts?.reset ? {} : { ...prevStyle, ...patch }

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
