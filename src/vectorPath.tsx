import svgpath from 'svgpath'
import {
	type Geometry2d,
	Group2d,
	Polygon2d,
	Polyline2d,
	type RecordProps,
	ShapeUtil,
	StateNode,
	SVGContainer,
	T,
	type TLResizeInfo,
	type TLShape,
	type TLShapeId,
	Vec,
	atom,
	createShapeId,
} from 'tldraw'

export const VECTOR_PATH_TYPE = 'vector-path'

export interface PathPoint {
	x: number
	y: number
}

export type LineCap = 'round' | 'butt' | 'square'
export type LineJoin = 'round' | 'miter' | 'bevel'
export type FillRule = 'nonzero' | 'evenodd'

// Notre forme : un tracé SVG (attribut d) avec couleurs en hexadécimal,
// une opacité pour le contour et une pour le remplissage, et une épaisseur libre.
declare module 'tldraw' {
	export interface TLGlobalShapePropsMap {
		[VECTOR_PATH_TYPE]: {
			d: string
			stroke: string
			strokeEnabled: boolean
			strokeOpacity: number
			strokeWidth: number
			strokeLinecap: LineCap
			strokeLinejoin: LineJoin
			fill: string
			fillEnabled: boolean
			fillOpacity: number
			fillRule: FillRule
			blur: number
		}
	}
}

export type VectorPathShape = TLShape<typeof VECTOR_PATH_TYPE>
export type VectorPathProps = VectorPathShape['props']

// Les réglages modifiables depuis le panneau (aussi appliqués aux prochains tracés)
export interface PenStyle {
	stroke: string
	strokeEnabled: boolean
	strokeOpacity: number
	strokeWidth: number
	strokeLinecap?: LineCap
	strokeLinejoin?: LineJoin
	fill: string
	fillEnabled: boolean
	fillOpacity: number
	blur: number
}

export const penStyle = atom<PenStyle>('penStyle', {
	stroke: '#1D1D1D',
	strokeEnabled: true,
	strokeOpacity: 1,
	strokeWidth: 2,
	strokeLinecap: 'round',
	strokeLinejoin: 'round',
	fill: '#FF5733',
	fillEnabled: false,
	fillOpacity: 1,
	blur: 0,
})

// Réglages spécifiques au surligneur (Stabilo) :
// - Bouts carrés / plats (strokeLinecap: 'square')
// - Semi-transparence intégrée (35 %, entre 30 % et 40 %)
// - Épaisseur large de feutre (24 px)
// - Jaune fluo Stabilo par défaut (#FFE066)
export interface StabiloStyle {
	stroke: string
	strokeEnabled: boolean
	strokeOpacity: number
	strokeWidth: number
	strokeLinecap: LineCap
	strokeLinejoin: LineJoin
	fill: string
	fillEnabled: boolean
	fillOpacity: number
	blur: number
}

export const stabiloStyle = atom<StabiloStyle>('stabiloStyle', {
	stroke: '#FFE066',
	strokeEnabled: true,
	strokeOpacity: 0.35,
	strokeWidth: 24,
	strokeLinecap: 'square',
	strokeLinejoin: 'round',
	fill: '#FFE066',
	fillEnabled: false,
	fillOpacity: 0.35,
	blur: 0,
})

export function pickStyle(props: VectorPathProps): PenStyle {
	return {
		stroke: props.stroke,
		strokeEnabled: props.strokeEnabled,
		strokeOpacity: props.strokeOpacity,
		strokeWidth: props.strokeWidth,
		strokeLinecap: props.strokeLinecap,
		strokeLinejoin: props.strokeLinejoin,
		fill: props.fill,
		fillEnabled: props.fillEnabled,
		fillOpacity: props.fillOpacity,
		blur: props.blur,
	}
}

const round = (n: number) => Math.round(n * 100) / 100

// Transforme une liste de points en une courbe SVG lisse et compacte
export function pointsToPath(points: PathPoint[]): string {
	if (points.length === 0) return ''
	const first = points[0]
	if (points.length === 1) {
		return `M${round(first.x)} ${round(first.y)}L${round(first.x + 0.01)} ${round(first.y)}`
	}
	let d = `M${round(first.x)} ${round(first.y)}`
	for (let i = 1; i < points.length - 1; i++) {
		const p = points[i]
		const next = points[i + 1]
		d += `Q${round(p.x)} ${round(p.y)} ${round((p.x + next.x) / 2)} ${round((p.y + next.y) / 2)}`
	}
	const last = points[points.length - 1]
	d += `L${round(last.x)} ${round(last.y)}`
	return d
}

// ---------------------------------------------------------------------------
// Attributs SVG du <path> : les mêmes sur le canvas et dans l'export.
// Une valeur par défaut du SVG (opacité 100 %, épaisseur 1, etc.) n'est pas écrite,
// et un contour ou un remplissage désactivé n'écrit aucune couleur.
// ---------------------------------------------------------------------------
export function svgPathAttributes(
	props: VectorPathProps,
	overrides: { d?: string; strokeWidth?: number; opacity?: number } = {}
): Record<string, string | number> {
	const opacity = overrides.opacity ?? 1
	const strokeWidth = overrides.strokeWidth ?? props.strokeWidth
	const attrs: Record<string, string | number> = { d: overrides.d ?? props.d }

	if (props.fillEnabled) {
		attrs['fill'] = props.fill
		const fillOpacity = round(props.fillOpacity * opacity)
		if (fillOpacity < 1) attrs['fill-opacity'] = fillOpacity
		if (props.fillRule !== 'nonzero') attrs['fill-rule'] = props.fillRule
	} else {
		attrs['fill'] = 'none'
	}

	if (props.strokeEnabled) {
		attrs['stroke'] = props.stroke
		const strokeOpacity = round(props.strokeOpacity * opacity)
		if (strokeOpacity < 1) attrs['stroke-opacity'] = strokeOpacity
		if (strokeWidth !== 1) attrs['stroke-width'] = round(strokeWidth)
		attrs['stroke-linecap'] = props.strokeLinecap || 'round'
		attrs['stroke-linejoin'] = props.strokeLinejoin || 'round'
	}
	if (props.blur > 0) attrs['filter'] = `blur(${round(props.blur)}px)`
	return attrs
}

// React veut des noms en camelCase (stroke-width -> strokeWidth)
function toReactAttributes(attrs: Record<string, string | number>) {
	const result: Record<string, string | number> = {}
	for (const [key, value] of Object.entries(attrs)) {
		result[key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value
	}
	return result
}

// ---------------------------------------------------------------------------
// Aplatit un tracé SVG en segments de droites (pour la sélection et les bornes).
// ---------------------------------------------------------------------------
export interface FlatSubpath {
	points: PathPoint[]
	closed: boolean
}

const CURVE_STEPS = 8

export function flattenPath(d: string): FlatSubpath[] {
	const subpaths: FlatSubpath[] = []
	let current: FlatSubpath | null = null
	let cx = 0
	let cy = 0
	let sx = 0
	let sy = 0

	const ensure = () => {
		if (!current) {
			current = { points: [{ x: cx, y: cy }], closed: false }
			subpaths.push(current)
		}
		return current
	}

	// svgpath expose ses segments (M, L, H, V, C, Q, Z en absolu) mais pas dans ses types
	const normalized = svgpath(d).abs().unshort().unarc() as unknown as {
		segments: Array<[string, ...number[]]>
	}
	for (const seg of normalized.segments) {
		const cmd = seg[0]
		if (cmd === 'M') {
			cx = seg[1]
			cy = seg[2]
			sx = cx
			sy = cy
			current = null
			ensure()
		} else if (cmd === 'L') {
			ensure().points.push({ x: seg[1], y: seg[2] })
			cx = seg[1]
			cy = seg[2]
		} else if (cmd === 'H') {
			ensure().points.push({ x: seg[1], y: cy })
			cx = seg[1]
		} else if (cmd === 'V') {
			ensure().points.push({ x: cx, y: seg[1] })
			cy = seg[1]
		} else if (cmd === 'Q') {
			const path = ensure()
			for (let i = 1; i <= CURVE_STEPS; i++) {
				const t = i / CURVE_STEPS
				const u = 1 - t
				path.points.push({
					x: u * u * cx + 2 * u * t * seg[1] + t * t * seg[3],
					y: u * u * cy + 2 * u * t * seg[2] + t * t * seg[4],
				})
			}
			cx = seg[3]
			cy = seg[4]
		} else if (cmd === 'C') {
			const path = ensure()
			for (let i = 1; i <= CURVE_STEPS; i++) {
				const t = i / CURVE_STEPS
				const u = 1 - t
				path.points.push({
					x: u * u * u * cx + 3 * u * u * t * seg[1] + 3 * u * t * t * seg[3] + t * t * t * seg[5],
					y: u * u * u * cy + 3 * u * u * t * seg[2] + 3 * u * t * t * seg[4] + t * t * t * seg[6],
				})
			}
			cx = seg[5]
			cy = seg[6]
		} else if (cmd === 'Z') {
			if (current) (current as FlatSubpath).closed = true
			cx = sx
			cy = sy
			current = null
		}
	}
	return subpaths
}

export class VectorPathShapeUtil extends ShapeUtil<VectorPathShape> {
	static override type = VECTOR_PATH_TYPE
	static override props: RecordProps<VectorPathShape> = {
		d: T.string,
		stroke: T.string,
		strokeEnabled: T.boolean,
		strokeOpacity: T.number,
		strokeWidth: T.number,
		strokeLinecap: T.literalEnum('round', 'butt', 'square'),
		strokeLinejoin: T.literalEnum('round', 'miter', 'bevel'),
		fill: T.string,
		fillEnabled: T.boolean,
		fillOpacity: T.number,
		fillRule: T.literalEnum('nonzero', 'evenodd'),
		blur: T.number,
	}

	getDefaultProps(): VectorPathProps {
		return {
			d: 'M0 0L0.01 0',
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
			fillRule: 'nonzero',
			...penStyle.get(),
		}
	}

	override canEdit() {
		return false
	}

	getGeometry(shape: VectorPathShape): Geometry2d {
		const { d, fillEnabled } = shape.props
		const parts: Geometry2d[] = []
		for (const sub of flattenPath(d)) {
			const points = sub.points.map((p) => new Vec(p.x, p.y))
			if (points.length < 2) points.push(new Vec(points[0].x + 0.01, points[0].y))
			if (fillEnabled && sub.closed && points.length >= 3) {
				parts.push(new Polygon2d({ points, isFilled: true }))
			} else {
				if (sub.closed) points.push(points[0].clone())
				parts.push(new Polyline2d({ points }))
			}
		}
		if (parts.length === 0) {
			return new Polyline2d({ points: [new Vec(0, 0), new Vec(0.01, 0)] })
		}
		return parts.length === 1 ? parts[0] : new Group2d({ children: parts })
	}

	override onResize(_shape: VectorPathShape, info: TLResizeInfo<VectorPathShape>) {
		const { scaleX, scaleY, initialShape } = info
		return {
			props: {
				d: svgpath(initialShape.props.d).scale(scaleX, scaleY).abs().round(2).toString(),
			},
		}
	}

	component(shape: VectorPathShape) {
		const attrs = toReactAttributes(svgPathAttributes(shape.props))
		return (
			<SVGContainer>
				<path
					{...attrs}
					style={{
						strokeLinecap: shape.props.strokeLinecap || 'round',
						strokeLinejoin: shape.props.strokeLinejoin || 'round',
					}}
				/>
			</SVGContainer>
		)
	}

	getIndicatorPath(shape: VectorPathShape) {
		return new Path2D(shape.props.d)
	}

	// Export intégré de tldraw (PNG, copier en SVG…)
	override toSvg(shape: VectorPathShape) {
		const attrs = toReactAttributes(svgPathAttributes(shape.props))
		return (
			<path
				{...attrs}
				style={{
					strokeLinecap: shape.props.strokeLinecap || 'round',
					strokeLinejoin: shape.props.strokeLinejoin || 'round',
				}}
			/>
		)
	}
}

// Outil stylo : on maintient le clic et on dessine
export class PenTool extends StateNode {
	static override id = 'pen'

	private shapeId: TLShapeId | null = null
	private origin = { x: 0, y: 0 }
	private points: PathPoint[] = []

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	override onPointerDown() {
		const p = this.editor.inputs.getCurrentPagePoint()
		this.shapeId = createShapeId()
		this.origin = { x: p.x, y: p.y }
		this.points = [{ x: 0, y: 0 }]
		// Un seul « annuler » pour tout le tracé
		this.editor.markHistoryStoppingPoint('pen-stroke')
		this.editor.createShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			x: p.x,
			y: p.y,
			props: { ...penStyle.get(), d: pointsToPath(this.points) },
		})
	}

	override onPointerMove() {
		if (!this.shapeId) return
		const p = this.editor.inputs.getCurrentPagePoint()
		const x = p.x - this.origin.x
		const y = p.y - this.origin.y
		const last = this.points[this.points.length - 1]
		// On ignore les micro-mouvements pour garder un SVG léger
		if (Math.hypot(x - last.x, y - last.y) < 1.5) return
		this.points = [...this.points, { x: round(x), y: round(y) }]
		this.editor.updateShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			props: { d: pointsToPath(this.points) },
		})
	}

	override onPointerUp() {
		this.finish()
	}

	override onCancel() {
		this.finish()
	}

	override onExit() {
		this.finish()
	}

	private finish() {
		this.shapeId = null
		this.points = []
	}
}