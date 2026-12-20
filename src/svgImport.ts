import svgpath from 'svgpath'
import { type Editor, createShapeId, type TLShapeId } from 'tldraw'
import { ensureSvgXmlns, normalizeColorToHex } from './svgRecolor'
import {
	type FillRule,
	type LineCap,
	type LineJoin,
	VECTOR_PATH_TYPE,
	type VectorPathProps,
} from './vectorPath'

export interface SvgImportResult {
	count: number
	ignored: string[]
}

export function isSvgMarkup(text: string): boolean {
	const trimmed = text.trim()
	if (!trimmed) return false
	return /^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!DOCTYPE[\s\S]*?>\s*)?<svg[\s>]/i.test(trimmed)
}

const round2 = (n: number) => Math.round(n * 100) / 100
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1)

// Éléments qui ne sont pas dessinés directement (définitions, masques, dégradés…)
const NOT_RENDERED = 'defs, symbol, clipPath, mask, pattern, marker, linearGradient, radialGradient, filter'

interface Paint {
	hex: string
	alpha: number
}

function toHex(r: number, g: number, b: number) {
	return (
		'#' +
		[r, g, b]
			.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0'))
			.join('')
			.toUpperCase()
	)
}

// Lit une couleur « calculée » par le navigateur (rgb, rgba, color(srgb…)) et la convertit en hexadécimal.
// Renvoie null pour « none » ou « transparent » (alpha = 0).
function parsePaint(value: string, root: Element, counters: { gradients: number }): Paint | null {
	const v = value.trim()
	const lower = v.toLowerCase()
	if (lower === '' || lower === 'none' || lower === 'transparent') return null

	const rgb = lower.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/)
	if (rgb) {
		let alpha = rgb[4] === undefined ? 1 : parseFloat(rgb[4])
		if (rgb[5] === '%') alpha /= 100
		const clamped = clamp01(alpha)
		if (clamped <= 0) return null
		return { hex: toHex(+rgb[1], +rgb[2], +rgb[3]), alpha: clamped }
	}

	const srgb = lower.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/)
	if (srgb) {
		const alpha = srgb[4] === undefined ? 1 : clamp01(parseFloat(srgb[4]))
		if (alpha <= 0) return null
		return {
			hex: toHex(+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255),
			alpha,
		}
	}

	// Dégradé : on garde la couleur de sa première étape
	const url = v.match(/^url\(\s*["']?#([^"')]+)["']?\s*\)/)
	if (url) {
		counters.gradients++
		const target = root.querySelector(`#${CSS.escape(url[1])}`)
		const stop = target?.querySelector('stop')
		if (stop) return parsePaint(getComputedStyle(stop).stopColor, root, { gradients: 0 })
	}

	const normalized = normalizeColorToHex(v)
	if (normalized) return { hex: normalized, alpha: 1 }

	return { hex: '#000000', alpha: 1 }
}

function num(el: Element, name: string, fallback = 0) {
	const value = parseFloat(el.getAttribute(name) ?? '')
	return Number.isFinite(value) ? value : fallback
}

// Convertit chaque type de forme SVG en tracé (attribut d), dans le repère de l'élément
function elementToPath(el: Element): string | null {
	switch (el.tagName.toLowerCase()) {
		case 'path':
			return el.getAttribute('d')
		case 'rect': {
			const x = num(el, 'x')
			const y = num(el, 'y')
			const w = num(el, 'width')
			const h = num(el, 'height')
			if (w <= 0 || h <= 0) return null
			let rx = el.hasAttribute('rx') ? num(el, 'rx') : NaN
			let ry = el.hasAttribute('ry') ? num(el, 'ry') : NaN
			if (Number.isNaN(rx) && Number.isNaN(ry)) rx = ry = 0
			else if (Number.isNaN(rx)) rx = ry
			else if (Number.isNaN(ry)) ry = rx
			rx = Math.min(rx, w / 2)
			ry = Math.min(ry, h / 2)
			if (rx <= 0 || ry <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`
			return (
				`M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}` +
				`V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}` +
				`H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
				`V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
			)
		}
		case 'circle':
		case 'ellipse': {
			const cx = num(el, 'cx')
			const cy = num(el, 'cy')
			const isCircle = el.tagName.toLowerCase() === 'circle'
			const rx = isCircle ? num(el, 'r') : num(el, 'rx')
			const ry = isCircle ? rx : num(el, 'ry')
			if (rx <= 0 || ry <= 0) return null
			return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`
		}
		case 'line':
			return `M${num(el, 'x1')} ${num(el, 'y1')}L${num(el, 'x2')} ${num(el, 'y2')}`
		case 'polyline':
		case 'polygon': {
			const numbers = (el.getAttribute('points') ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.map(Number) ?? []
			if (numbers.length < 4) return null
			let d = `M${numbers[0]} ${numbers[1]}`
			for (let i = 2; i + 1 < numbers.length; i += 2) d += `L${numbers[i]} ${numbers[i + 1]}`
			return el.tagName.toLowerCase() === 'polygon' ? d + 'Z' : d
		}
	}
	return null
}

// Retire ce qui pourrait exécuter du code (scripts, gestionnaires onclick…)
function sanitize(root: Element) {
	root.querySelectorAll('script, foreignObject, iframe, object, embed').forEach((n) => n.remove())
	for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
		for (const attr of Array.from(el.attributes)) {
			const name = attr.name.toLowerCase()
			const isScriptLink = (name === 'href' || name === 'xlink:href') && /^\s*javascript:/i.test(attr.value)
			if (name.startsWith('on') || isScriptLink) el.removeAttribute(attr.name)
		}
	}
}

function isHidden(el: Element, root: Element) {
	for (let n: Element | null = el; n; n = n.parentElement) {
		if (getComputedStyle(n).display === 'none') return true
		if (n === root) break
	}
	const visibility = getComputedStyle(el).visibility
	return visibility === 'hidden' || visibility === 'collapse'
}

function groupOpacity(el: Element, root: Element) {
	let product = 1
	for (let n: Element | null = el; n; n = n.parentElement) {
		product *= clamp01(parseFloat(getComputedStyle(n).opacity))
		if (n === root) break
	}
	return product
}

// Importe un fichier SVG : chaque forme devient un tracé modifiable, les couleurs passent en hexadécimal,
// et les tracés d'un même fichier sont regroupés, centrés dans la vue.
export function importSvgText(
	editor: Editor,
	svgText: string,
	opts?: { point?: { x: number; y: number } }
): SvgImportResult {
	const doc = new DOMParser().parseFromString(ensureSvgXmlns(svgText), 'image/svg+xml')
	const parsedRoot = doc.documentElement
	if (doc.querySelector('parsererror') || parsedRoot.tagName.toLowerCase() !== 'svg') {
		throw new Error("ce fichier n'est pas un SVG valide")
	}
	sanitize(parsedRoot)

	// Le SVG est posé hors écran le temps de l'import : le navigateur calcule pour nous
	// les transformations, les styles CSS et les couleurs finales de chaque élément.
	const host = document.createElement('div')
	host.style.cssText =
		'position:fixed;left:-20000px;top:0;width:1000px;height:1000px;overflow:hidden;pointer-events:none;'
	const root = document.importNode(parsedRoot, true) as unknown as SVGSVGElement
	host.appendChild(root)
	document.body.appendChild(host)

	try {
		const vb = root.viewBox.baseVal
		let box: { x: number; y: number; w: number; h: number }
		if (vb && vb.width > 0 && vb.height > 0) {
			box = { x: vb.x, y: vb.y, w: vb.width, h: vb.height }
		} else {
			const b = root.getBBox()
			box = { x: b.x, y: b.y, w: b.width || 100, h: b.height || 100 }
		}

		const rootCtm = root.getScreenCTM()
		if (!rootCtm) throw new Error("impossible de lire ce SVG")
		const rootInverse = rootCtm.inverse()

		const ignored: string[] = []
		const effects = root.querySelectorAll('[clip-path], [mask], [filter]').length
		const unsupported = root.querySelectorAll('text, image, use').length
		if (unsupported > 0) ignored.push(`${unsupported} texte(s), image(s) ou clone(s)`)
		if (effects > 0) ignored.push(`${effects} masque(s) ou filtre(s)`)
		const counters = { gradients: 0 }

		const center = opts?.point ?? editor.getViewportPageBounds().center
		const originX = center.x - box.w / 2
		const originY = center.y - box.h / 2

		const elements = Array.from(
			root.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon')
		).filter((el) => !el.closest(NOT_RENDERED)) as SVGGraphicsElement[]

		const shapes: Array<{
			id: TLShapeId
			type: typeof VECTOR_PATH_TYPE
			x: number
			y: number
			props: VectorPathProps
		}> = []

		for (const el of elements) {
			if (isHidden(el, root)) continue
			const rawPath = elementToPath(el)
			const ctm = el.getScreenCTM()
			if (!rawPath || !ctm) continue

			const m = new DOMMatrix().translate(-box.x, -box.y).multiply(rootInverse).multiply(ctm)
			let d: string
			try {
				d = svgpath(rawPath)
					.matrix([m.a, m.b, m.c, m.d, m.e, m.f])
					.abs()
					.unshort()
					.unarc()
					.round(2)
					.toString()
			} catch {
				continue
			}
			if (!d) continue

			const cs = getComputedStyle(el)
			const isLine = el.tagName.toLowerCase() === 'line'
			const fillPaint = isLine ? null : parsePaint(cs.fill, root, counters)
			const strokePaint = parsePaint(cs.stroke, root, counters)
			const opacity = groupOpacity(el, root)
			const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))
			const rawWidth = parseFloat(cs.strokeWidth)
			const strokeWidth = round2((Number.isFinite(rawWidth) ? rawWidth : 1) * scale)

			const linecap = (['round', 'square'].includes(cs.strokeLinecap) ? cs.strokeLinecap : 'butt') as LineCap
			const linejoin = (['round', 'bevel'].includes(cs.strokeLinejoin) ? cs.strokeLinejoin : 'miter') as LineJoin
			const fillRule = (cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero') as FillRule

			shapes.push({
				id: createShapeId(),
				type: VECTOR_PATH_TYPE,
				x: originX,
				y: originY,
				props: {
					d,
					stroke: strokePaint?.hex ?? '#000000',
					strokeEnabled: !!strokePaint && strokeWidth > 0,
					strokeOpacity: round2(clamp01(parseFloat(cs.strokeOpacity)) * (strokePaint?.alpha ?? 1) * opacity),
					strokeWidth: strokeWidth > 0 ? strokeWidth : 1,
					strokeLinecap: linecap,
					strokeLinejoin: linejoin,
					fill: fillPaint?.hex ?? '#000000',
					fillEnabled: !!fillPaint,
					fillOpacity: round2(clamp01(parseFloat(cs.fillOpacity)) * (fillPaint?.alpha ?? 1) * opacity),
					fillRule,
					blur: 0,
				},
			})
		}

		if (counters.gradients > 0) ignored.push(`${counters.gradients} dégradé(s) remplacé(s) par une couleur unie`)

		if (shapes.length > 0) {
			const ids = shapes.map((s) => s.id)
			editor.markHistoryStoppingPoint('import-svg')
			editor.run(() => {
				editor.createShapes(shapes)
				if (ids.length > 1) editor.groupShapes(ids, { select: true })
				else editor.select(...ids)
			})
		}

		return { count: shapes.length, ignored }
	} finally {
		host.remove()
	}
}