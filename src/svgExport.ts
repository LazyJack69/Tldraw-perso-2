import svgpath from 'svgpath'
import type { Editor, TLShapeId } from 'tldraw'
import { VECTOR_PATH_TYPE, type VectorPathShape, flattenPath, svgPathAttributes } from './vectorPath'

const round2 = (n: number) => Math.round(n * 100) / 100

const escapeAttr = (value: string | number) =>
	String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Exporte les tracés vectoriels en un SVG propre :
// - les groupes sont aplatis (aucune balise <g> imbriquée), les positions sont intégrées aux tracés
// - toutes les couleurs sont en hexadécimal, les valeurs par défaut du SVG ne sont pas écrites
// Par défaut : la sélection s'il y en a une, sinon tous les tracés de la page.
// On peut aussi passer une liste précise de formes (utilisé pour la miniature des icônes).
// Renvoie null s'il n'y a rien à exporter.
export function exportVectorSvg(
	editor: Editor,
	ids?: TLShapeId[],
	opts?: { background?: boolean }
): string | null {
	const selected = ids ?? editor.getSelectedShapeIds()
	const scope = selected.length > 0 ? editor.getShapeAndDescendantIds(selected) : null

	const shapes = editor
		.getCurrentPageShapesSorted()
		.filter(
			(s): s is VectorPathShape =>
				editor.isShapeOfType(s, VECTOR_PATH_TYPE) && (scope === null || scope.has(s.id))
		)

	// 1re passe : tracés en coordonnées de la page + limites
	const items = []
	let minX = Infinity
	let minY = Infinity
	let maxX = -Infinity
	let maxY = -Infinity

	for (const shape of shapes) {
		const m = editor.getShapePageTransform(shape)
		const d = svgpath(shape.props.d).matrix([m.a, m.b, m.c, m.d, m.e, m.f]).abs().unshort().round(2).toString()
		const strokeWidth = shape.props.strokeWidth * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))
		const pad = shape.props.strokeEnabled ? strokeWidth / 2 : 0

		let found = false
		for (const sub of flattenPath(d)) {
			for (const p of sub.points) {
				found = true
				minX = Math.min(minX, p.x - pad)
				minY = Math.min(minY, p.y - pad)
				maxX = Math.max(maxX, p.x + pad)
				maxY = Math.max(maxY, p.y + pad)
			}
		}
		if (found) items.push({ shape, d, strokeWidth })
	}

	if (items.length === 0) return null

	// 2e passe : on recale le dessin en (0, 0) et on écrit les <path>
	const width = round2(maxX - minX) || 1
	const height = round2(maxY - minY) || 1
	let blurCount = 0
	const defs: string[] = []
	const lines = items.map(({ shape, d, strokeWidth }) => {
		const shifted = svgpath(d).translate(-minX, -minY).round(2).toString()
		const attrs = svgPathAttributes(shape.props, { d: shifted, strokeWidth, opacity: shape.opacity })
		if ('filter' in attrs) {
			const id = `blur${++blurCount}`
			defs.push(
				`\t\t<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${round2(shape.props.blur / 2)}"/></filter>`
			)
			attrs['filter'] = `url(#${id})`
		}
		const text = Object.entries(attrs)
			.map(([name, value]) => `${name}="${escapeAttr(value)}"`)
			.join(' ')
		return `\t<path ${text}/>`
	})

	const hasBackground = opts?.background ?? false
	const bgRect = hasBackground ? [`\t<rect width="${width}" height="${height}" fill="#ffffff"/>`] : []

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
		...(defs.length > 0 ? [`\t<defs>`, ...defs, `\t</defs>`] : []),
		...bgRect,
		...lines,
		'</svg>',
		'',
	].join('\n')
}