import { logDiagnostic } from './debugLogger'
import { ensureSvgXmlns, inlineEmbeddedSvgImages, sanitizeSvgElement } from './svgRecolor'

export interface SvgAnalysisResult {
	valid: boolean
	parseError?: string
	totalElements: number
	drawableCount: number
	tagCounts: Record<string, number>
	groupCount: number
	emptyGroupCount: number
	useCount: number
	embeddedSvgImageCount: number
	brokenUseRefs: string[]
	cyclicUseRefs: string[]
	styleTagCount: number
	commentCount: number
	metadataCount: number
	externalRefs: string[]
	hasViewBox: boolean
	warnings: string[]
}

export interface SvgCleanResult {
	originalSvg: string
	cleanedSvg: string
	changes: string[]
	warnings: string[]
	beforeAnalysis: SvgAnalysisResult
	afterAnalysis: SvgAnalysisResult
	beforeBytes: number
	afterBytes: number
}

const DRAWABLE_TAGS = new Set(['path', 'circle', 'ellipse', 'rect', 'polygon', 'polyline', 'line'])
const EDITOR_ATTR_PREFIXES = ['inkscape:', 'sodipodi:', 'sketch:', 'xmlns:inkscape', 'xmlns:sodipodi', 'xmlns:sketch', 'xmlns:illustrator', 'xmlns:serif', 'xmlns:figma']
const EDITOR_EXACT_ATTRS = new Set(['data-name', 'xml:space', 'enable-background'])

const UNSAFE_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed'])

function byteSize(str: string): number {
	return new TextEncoder().encode(str).length
}

function getRefAttr(el: Element): string | null {
	return el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? null
}

function isLocalFragmentRef(ref: string | null): ref is string {
	return typeof ref === 'string' && ref.startsWith('#') && ref.length > 1
}

function isExternalRef(ref: string | null): boolean {
	if (!ref) return false
	const trimmed = ref.trim()
	return /^(file:|https?:|ftp:)/i.test(trimmed)
}

function countComments(node: Node): number {
	let count = 0
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === 8) {
			count++
		} else if (child.nodeType === 1) {
			count += countComments(child)
		}
	}
	return count
}

function stripComments(node: Node): number {
	let removed = 0
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === 8) {
			node.removeChild(child)
			removed++
		} else if (child.nodeType === 1) {
			removed += stripComments(child)
		}
	}
	return removed
}

function parseSimpleStyleRules(cssText: string): Array<{ selector: string; decls: Array<{ prop: string; value: string }> }> {
	const cleaned = cssText.replace(/\/\*[\s\S]*?\*\//g, '')
	const rules: Array<{ selector: string; decls: Array<{ prop: string; value: string }> }> = []
	let i = 0
	while (i < cleaned.length) {
		const open = cleaned.indexOf('{', i)
		if (open === -1) break
		const selector = cleaned.slice(i, open).trim()
		let depth = 1
		let j = open + 1
		while (j < cleaned.length && depth > 0) {
			if (cleaned[j] === '{') depth++
			else if (cleaned[j] === '}') depth--
			j++
		}
		const body = cleaned.slice(open + 1, j - 1).trim()
		i = j

		// Skip @media / @keyframes / pseudo-selectors so we never corrupt complex CSS
		if (!selector || selector.startsWith('@') || selector.includes(':')) continue

		const decls: Array<{ prop: string; value: string }> = []
		for (const part of body.split(';')) {
			const colon = part.indexOf(':')
			if (colon === -1) continue
			const prop = part.slice(0, colon).trim().toLowerCase()
			const value = part.slice(colon + 1).replace(/\s*!important\s*$/i, '').trim()
			if (prop && value) decls.push({ prop, value })
		}
		if (decls.length > 0) {
			for (const sub of selector.split(',')) {
				const trimmed = sub.trim()
				if (trimmed && !trimmed.includes(':')) {
					rules.push({ selector: trimmed, decls })
				}
			}
		}
	}
	return rules
}

function mergeInlineStyle(el: Element, newDecls: Array<{ prop: string; value: string }>) {
	const existing = new Map<string, string>()
	const raw = el.getAttribute('style')
	if (raw) {
		for (const part of raw.split(';')) {
			const colon = part.indexOf(':')
			if (colon === -1) continue
			const prop = part.slice(0, colon).trim().toLowerCase()
			const val = part.slice(colon + 1).trim()
			if (prop && val) existing.set(prop, val)
		}
	}
	for (const d of newDecls) {
		if (!existing.has(d.prop)) {
			existing.set(d.prop, d.value)
		}
	}
	const serialized = Array.from(existing.entries())
		.map(([k, v]) => `${k}:${v}`)
		.join(';')
	if (serialized) {
		el.setAttribute('style', serialized)
	}
}

function escapeXmlText(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
}

function escapeXmlAttr(str: string): string {
	return escapeXmlText(str).replace(/"/g, '&quot;')
}

function prettyFormatNode(node: Node, depth = 0): string {
	const indent = '  '.repeat(depth)
	if (node.nodeType === 3) {
		const text = node.textContent?.trim() ?? ''
		return text ? `${indent}${escapeXmlText(text)}` : ''
	}
	if (node.nodeType !== 1) return ''
	const el = node as Element
	const tag = el.tagName
	const attrs = Array.from(el.attributes)
		.map((a) => `${a.name}="${escapeXmlAttr(a.value)}"`)
		.join(' ')
	const openTag = attrs ? `<${tag} ${attrs}` : `<${tag}`

	const children = Array.from(el.childNodes).filter((c) => {
		if (c.nodeType === 1) return true
		if (c.nodeType === 3 && (c.textContent?.trim().length ?? 0) > 0) return true
		return false
	})

	if (children.length === 0) {
		return `${indent}${openTag} />`
	}

	if (children.length === 1 && children[0].nodeType === 3) {
		const text = children[0].textContent?.trim() ?? ''
		const content = tag.toLowerCase() === 'style' ? text : escapeXmlText(text)
		return `${indent}${openTag}>${content}</${tag}>`
	}

	const inner = children
		.map((c) => prettyFormatNode(c, depth + 1))
		.filter(Boolean)
		.join('\n')
	return `${indent}${openTag}>\n${inner}\n${indent}</${tag}>`
}

export function analyzeSvg(rawSvg: string): SvgAnalysisResult {
	const normalized = ensureSvgXmlns(rawSvg)
	const doc = new DOMParser().parseFromString(normalized, 'image/svg+xml')
	const root = doc.documentElement
	const parseErrorNode = doc.querySelector('parsererror')

	if (!root || parseErrorNode || root.tagName.toLowerCase() !== 'svg') {
		return {
			valid: false,
			parseError: parseErrorNode?.textContent?.trim() || 'Document SVG invalide',
			totalElements: 0,
			drawableCount: 0,
			tagCounts: {},
			groupCount: 0,
			emptyGroupCount: 0,
			useCount: 0,
			embeddedSvgImageCount: 0,
			brokenUseRefs: [],
			cyclicUseRefs: [],
			styleTagCount: 0,
			commentCount: 0,
			metadataCount: 0,
			externalRefs: [],
			hasViewBox: false,
			warnings: ['Erreur de parsing XML : le fichier ne semble pas être un SVG valide.'],
		}
	}

	const tagCounts: Record<string, number> = {}
	let totalElements = 0
	let drawableCount = 0
	let groupCount = 0
	let emptyGroupCount = 0
	let useCount = 0
	let embeddedSvgImageCount = 0
	let styleTagCount = 0
	let metadataCount = 0
	const brokenUseRefs: string[] = []
	const cyclicUseRefs: string[] = []
	const externalRefs: string[] = []

	const allEls = [root, ...Array.from(root.querySelectorAll('*'))]
	for (const el of allEls) {
		const tag = el.tagName.toLowerCase()
		totalElements++
		tagCounts[tag] = (tagCounts[tag] ?? 0) + 1

		if (DRAWABLE_TAGS.has(tag) && !el.closest('defs, mask, clippath, filter, symbol')) {
			drawableCount++
		}
		if (tag === 'g') {
			groupCount++
			if (el.children.length === 0 && (el.textContent?.trim().length ?? 0) === 0) {
				emptyGroupCount++
			}
		}
		if (tag === 'style') styleTagCount++
		if (tag === 'metadata') metadataCount++
		if (tag === 'use') {
			useCount++
			const ref = getRefAttr(el)
			if (isExternalRef(ref)) {
				externalRefs.push(ref!)
			} else if (isLocalFragmentRef(ref)) {
				const targetId = ref.slice(1)
				let target: Element | null = null
				try {
					target = root.querySelector(`#${CSS.escape(targetId)}`)
				} catch {
					target = null
				}
				if (!target) {
					brokenUseRefs.push(ref)
				} else if (target === el || target.contains(el)) {
					cyclicUseRefs.push(ref)
				}
			}
		}
		if (tag === 'image') {
			const ref = getRefAttr(el)
			if (isExternalRef(ref)) externalRefs.push(ref!)
			else if (typeof ref === 'string' && /^data:image\/svg\+xml/i.test(ref.trim())) {
				embeddedSvgImageCount++
			}
		}
	}

	const commentCount = countComments(doc)
	const hasViewBox = Boolean(root.getAttribute('viewBox')?.trim())
	const warnings: string[] = []

	if (!hasViewBox) warnings.push('Attribut viewBox manquant (sera déduit si possible).')
	if (metadataCount > 0) warnings.push(`${metadataCount} bloc(s) <metadata> d’éditeur détecté(s).`)
	if (commentCount > 0) warnings.push(`${commentCount} commentaire(s) XML détecté(s).`)
	if (emptyGroupCount > 0) warnings.push(`${emptyGroupCount} groupe(s) <g> vide(s).`)
	if (useCount > 0) warnings.push(`${useCount} référence(s) <use> détectée(s).`)
	if (embeddedSvgImageCount > 0) {
		warnings.push(`${embeddedSvgImageCount} SVG imbriqué(s) dans <image> (sera déplié pour édition par partie).`)
	}
	if (brokenUseRefs.length > 0) warnings.push(`Référence(s) <use> introuvable(s) : ${brokenUseRefs.join(', ')}`)
	if (cyclicUseRefs.length > 0) warnings.push(`Référence(s) <use> circulaire(s) : ${cyclicUseRefs.join(', ')}`)
	if (styleTagCount > 0) warnings.push(`${styleTagCount} bloc(s) <style> CSS interne(s).`)
	if (externalRefs.length > 0) warnings.push(`Référence(s) externe(s) (non modifiées) : ${externalRefs.slice(0, 3).join(', ')}`)

	return {
		valid: true,
		totalElements,
		drawableCount,
		tagCounts,
		groupCount,
		emptyGroupCount,
		useCount,
		embeddedSvgImageCount,
		brokenUseRefs,
		cyclicUseRefs,
		styleTagCount,
		commentCount,
		metadataCount,
		externalRefs,
		hasViewBox,
		warnings,
	}
}

export function cleanAndRewriteSvg(rawSvg: string): SvgCleanResult {
	const beforeAnalysis = analyzeSvg(rawSvg)
	const beforeBytes = byteSize(rawSvg)
	const changes: string[] = []
	const warnings: string[] = [...beforeAnalysis.warnings]

	if (!beforeAnalysis.valid) {
		return {
			originalSvg: rawSvg,
			cleanedSvg: rawSvg,
			changes,
			warnings,
			beforeAnalysis,
			afterAnalysis: beforeAnalysis,
			beforeBytes,
			afterBytes: beforeBytes,
		}
	}

	const doc = new DOMParser().parseFromString(ensureSvgXmlns(rawSvg), 'image/svg+xml')
	const root = doc.documentElement
	sanitizeSvgElement(root)

	// 1. Strip unsafe nodes just in case
	let removedUnsafe = 0
	for (const el of Array.from(root.querySelectorAll('*'))) {
		if (UNSAFE_TAGS.has(el.tagName.toLowerCase())) {
			el.remove()
			removedUnsafe++
		}
	}
	if (removedUnsafe > 0) changes.push(`${removedUnsafe} balise(s) non sécurisée(s) supprimée(s)`)

	// 2. Strip XML comments
	const removedComments = stripComments(doc)
	if (removedComments > 0) changes.push(`${removedComments} commentaire(s) XML supprimé(s)`)

	// 3. Strip editor metadata nodes and attributes
	let removedMeta = 0
	for (const meta of Array.from(root.querySelectorAll('metadata, title[data-editor], desc[data-editor]'))) {
		meta.remove()
		removedMeta++
	}
	if (removedMeta > 0) changes.push(`${removedMeta} bloc(s) <metadata> supprimé(s)`)

	let removedEditorAttrs = 0
	for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
		for (const attr of Array.from(el.attributes)) {
			const lower = attr.name.toLowerCase()
			if (
				EDITOR_EXACT_ATTRS.has(lower) ||
				EDITOR_ATTR_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))
			) {
				el.removeAttribute(attr.name)
				removedEditorAttrs++
			}
		}
	}
	if (removedEditorAttrs > 0) changes.push(`${removedEditorAttrs} attribut(s) d’éditeur nettoyé(s)`)

	// 4. Inline simple <style> rules (without pseudo-selectors or @media)
	let inlinedStyleCount = 0
	for (const styleEl of Array.from(root.querySelectorAll('style'))) {
		const rawCss = styleEl.textContent ?? ''
		const hasComplexCss = /@|:(?!\s*[\w#-])/i.test(rawCss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^}]*\}/g, ''))
		if (hasComplexCss) continue
		const rules = parseSimpleStyleRules(rawCss)
		if (rules.length === 0) continue

		for (const rule of rules) {
			try {
				const matched = Array.from(root.querySelectorAll(rule.selector))
				for (const target of matched) {
					if (target.closest('mask, clippath, filter')) continue
					mergeInlineStyle(target, rule.decls)
					inlinedStyleCount++
				}
			} catch {
				// Leave selector untouched if invalid
			}
		}
		styleEl.remove()
	}
	if (inlinedStyleCount > 0) changes.push(`${inlinedStyleCount} règle(s) <style> intégrée(s) en ligne`)

	// 4b. Unfold embedded <image href="data:image/svg+xml;..."> emitted by tldraw grouped exports
	const inlinedImageSvgCount = inlineEmbeddedSvgImages(root)
	if (inlinedImageSvgCount > 0) {
		changes.push(`${inlinedImageSvgCount} SVG imbriqué(s) dans <image> déplié(s)`)
	}

	// 5. Safely inline local <use href="#id"> references (preserving x/y/transform & cycle protection)
	let inlinedUseCount = 0
	const expandUse = (useEl: Element, seenIds: Set<string>, depth: number) => {
		if (depth > 8) return
		const ref = getRefAttr(useEl)
		if (!isLocalFragmentRef(ref)) return
		const targetId = ref.slice(1)
		if (seenIds.has(targetId)) return

		let target: Element | null = null
		try {
			target = root.querySelector(`#${CSS.escape(targetId)}`)
		} catch {
			target = null
		}
		if (!target || target === useEl || target.contains(useEl)) return

		const targetTag = target.tagName.toLowerCase()
		const wrapper = doc.createElementNS('http://www.w3.org/2000/svg', 'g')
		for (const attr of Array.from(useEl.attributes)) {
			const lower = attr.name.toLowerCase()
			if (lower === 'href' || lower === 'xlink:href' || lower === 'x' || lower === 'y' || lower === 'width' || lower === 'height' || lower === 'id') {
				continue
			}
			wrapper.setAttribute(attr.name, attr.value)
		}

		const ux = parseFloat(useEl.getAttribute('x') ?? '0') || 0
		const uy = parseFloat(useEl.getAttribute('y') ?? '0') || 0
		if (ux !== 0 || uy !== 0) {
			const existingTransform = wrapper.getAttribute('transform')
			const translate = `translate(${ux} ${uy})`
			wrapper.setAttribute('transform', existingTransform ? `${existingTransform} ${translate}` : translate)
		}

		if (targetTag === 'symbol') {
			for (const child of Array.from(target.children)) {
				wrapper.appendChild(child.cloneNode(true))
			}
		} else {
			const clone = target.cloneNode(true) as Element
			clone.removeAttribute('id')
			wrapper.appendChild(clone)
		}

		const nextSeen = new Set(seenIds)
		nextSeen.add(targetId)
		for (const nestedUse of Array.from(wrapper.querySelectorAll('use'))) {
			expandUse(nestedUse, nextSeen, depth + 1)
		}

		useEl.replaceWith(wrapper)
		inlinedUseCount++
	}

	const topUses = Array.from(root.querySelectorAll('use')).filter(
		(u) => !u.closest('defs, mask, clippath, filter, symbol')
	)
	for (const useEl of topUses) {
		expandUse(useEl, new Set(), 0)
	}
	if (inlinedUseCount > 0) changes.push(`${inlinedUseCount} référence(s) <use> résolue(s)`)

	// 6. Remove empty <g> groups bottom-up
	let removedGroups = 0
	let changedGroup = true
	while (changedGroup) {
		changedGroup = false
		for (const g of Array.from(root.querySelectorAll('g')).reverse()) {
			if (g.closest('mask, clippath, filter, defs')) continue
			if (g.children.length === 0 && (g.textContent?.trim().length ?? 0) === 0) {
				g.remove()
				removedGroups++
				changedGroup = true
			}
		}
	}
	if (removedGroups > 0) changes.push(`${removedGroups} groupe(s) <g> vide(s) supprimé(s)`)

	// 7. Unwrap redundant attribute-less single-child <g> wrappers
	let unwrappedGroups = 0
	for (const g of Array.from(root.querySelectorAll('g')).reverse()) {
		if (g.closest('mask, clippath, filter, defs')) continue
		if (g.attributes.length === 0 && g.children.length === 1 && g.parentNode) {
			g.replaceWith(g.children[0])
			unwrappedGroups++
		}
	}
	if (unwrappedGroups > 0) changes.push(`${unwrappedGroups} groupe(s) <g> redondant(s) simplifié(s)`)

	// 8. Ensure xmlns and viewBox
	if (!root.getAttribute('xmlns')) {
		root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
	}
	if (!root.getAttribute('viewBox')) {
		const w = parseFloat(root.getAttribute('width') ?? '')
		const h = parseFloat(root.getAttribute('height') ?? '')
		if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
			root.setAttribute('viewBox', `0 0 ${w} ${h}`)
			changes.push(`viewBox="0 0 ${w} ${h}" ajouté`)
		}
	}

	const cleanedSvg = prettyFormatNode(root, 0)
	const afterAnalysis = analyzeSvg(cleanedSvg)
	const afterBytes = byteSize(cleanedSvg)

	logDiagnostic('svg', 'info', `SVG analyzed & cleaned (${beforeAnalysis.drawableCount} drawable shapes)`, {
		changes,
		warnings: afterAnalysis.warnings,
		beforeBytes,
		afterBytes,
	})

	return {
		originalSvg: rawSvg,
		cleanedSvg,
		changes,
		warnings: afterAnalysis.warnings,
		beforeAnalysis,
		afterAnalysis,
		beforeBytes,
		afterBytes,
	}
}
