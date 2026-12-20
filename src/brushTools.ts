import { StateNode, type TLShapeId, createShapeId } from 'tldraw'
import { classicBrushPath, quillPath } from './freehand'
import { type SavedIcon, getStampIcon, getStampStep } from './iconLibrary'
import { type PathPoint, VECTOR_PATH_TYPE, penStyle, pointsToPath, stabiloStyle } from './vectorPath'

const round = (n: number) => Math.round(n * 100) / 100

// Base des outils « on clique, on glisse » (utilisée par la Flèche).
// Chaque outil dit seulement comment construire son tracé à partir du décalage (dx, dy).
abstract class DragPathTool extends StateNode {
	private shapeId: TLShapeId | null = null
	private origin = { x: 0, y: 0 }

	protected abstract buildPath(dx: number, dy: number, strokeWidth: number): string

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	override onPointerDown() {
		const p = this.editor.inputs.getCurrentPagePoint()
		this.shapeId = createShapeId()
		this.origin = { x: p.x, y: p.y }
		this.editor.markHistoryStoppingPoint('drag-path')
		this.editor.createShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			x: p.x,
			y: p.y,
			props: { ...penStyle.get(), d: this.buildPath(0, 0, penStyle.get().strokeWidth) },
		})
	}

	override onPointerMove() {
		if (!this.shapeId) return
		const p = this.editor.inputs.getCurrentPagePoint()
		let dx = p.x - this.origin.x
		let dy = p.y - this.origin.y

		// Maj enfoncée : l'angle est calé par pas de 15°
		if (this.editor.inputs.getShiftKey()) {
			const step = Math.PI / 12
			const angle = Math.round(Math.atan2(dy, dx) / step) * step
			const length = Math.hypot(dx, dy)
			dx = Math.cos(angle) * length
			dy = Math.sin(angle) * length
		}

		this.editor.updateShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			props: { d: this.buildPath(round(dx), round(dy), penStyle.get().strokeWidth) },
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
	}
}

// Base des pinceaux à épaisseur variable : le trait dessiné est un contour rempli.
// Sa couleur et son opacité viennent des réglages « Contour » du panneau au moment où on dessine ;
// ensuite, on les modifie dans la section « Remplissage » du panneau.
abstract class OutlineBrushTool extends StateNode {
	private shapeId: TLShapeId | null = null
	private origin = { x: 0, y: 0 }
	private points: PathPoint[] = []

	protected abstract buildPath(points: PathPoint[], width: number): string

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	// Les réglages d'un tracé à contour rempli : la couleur du contour devient celle du remplissage.
	// (le pinceau flou redéfinit cette méthode pour dessiner un trait plein au lieu d'un contour rempli)
	protected props(d: string) {
		const style = penStyle.get()
		return {
			...style,
			d,
			fill: style.stroke,
			fillEnabled: true,
			fillOpacity: style.strokeOpacity,
			strokeEnabled: false,
		}
	}

	override onPointerDown() {
		const p = this.editor.inputs.getCurrentPagePoint()
		this.shapeId = createShapeId()
		this.origin = { x: p.x, y: p.y }
		this.points = [{ x: 0, y: 0 }]
		this.editor.markHistoryStoppingPoint('brush-stroke')
		this.editor.createShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			x: p.x,
			y: p.y,
			props: this.props(this.buildPath(this.points, penStyle.get().strokeWidth)),
		})
	}

	override onPointerMove() {
		if (!this.shapeId) return
		const p = this.editor.inputs.getCurrentPagePoint()
		const x = p.x - this.origin.x
		const y = p.y - this.origin.y
		const last = this.points[this.points.length - 1]
		if (Math.hypot(x - last.x, y - last.y) < 1) return
		this.points = [...this.points, { x: round(x), y: round(y) }]
		this.editor.updateShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			props: { d: this.buildPath(this.points, penStyle.get().strokeWidth) },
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

// Pinceau classique : le trait s'affine quand on va vite
export class ClassicBrushTool extends OutlineBrushTool {
	static override id = 'classic-brush'

	protected buildPath(points: PathPoint[], width: number) {
		return classicBrushPath(points, width)
	}
}

// Plume : bec plat à 45°, trait épais ou fin selon la direction (effet calligraphie)
export class QuillTool extends OutlineBrushTool {
	static override id = 'quill'

	protected buildPath(points: PathPoint[], width: number) {
		return quillPath(points, width)
	}
}

// Flèche : une ligne avec une pointe ouverte au bout (la taille de la pointe suit l'épaisseur du trait)
export class ArrowTool extends DragPathTool {
	static override id = 'vector-arrow'

	protected buildPath(dx: number, dy: number, strokeWidth: number) {
		const length = Math.hypot(dx, dy)
		if (length < 1) return `M0 0L${dx} ${dy}`

		const headLength = Math.min(Math.max(12, strokeWidth * 5), length)
		const angle = Math.atan2(dy, dx)
		const spread = (28 * Math.PI) / 180
		const x1 = dx - headLength * Math.cos(angle - spread)
		const y1 = dy - headLength * Math.sin(angle - spread)
		const x2 = dx - headLength * Math.cos(angle + spread)
		const y2 = dy - headLength * Math.sin(angle + spread)
		return `M0 0L${dx} ${dy}M${round(x1)} ${round(y1)}L${dx} ${dy}L${round(x2)} ${round(y2)}`
	}
}

// Tampon : un clic pose l'icône choisie dans la bibliothèque ; en glissant, on en pose en continu
// (la distance entre deux tampons se règle avec le curseur « Espacement »)
export class StampTool extends StateNode {
	static override id = 'stamp'

	private last: { x: number; y: number } | null = null

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	private place(icon: SavedIcon, x: number, y: number) {
		this.editor.putContentOntoCurrentPage(icon.content, { point: { x, y }, select: false })
	}

	override onPointerDown() {
		const icon = getStampIcon()
		if (!icon) return
		const p = this.editor.inputs.getCurrentPagePoint()
		// Un seul « annuler » pour tout ce qui a été tamponné pendant ce clic-glissé
		this.editor.markHistoryStoppingPoint('stamp')
		this.place(icon, p.x, p.y)
		this.last = { x: p.x, y: p.y }
	}

	override onPointerMove() {
		const icon = getStampIcon()
		if (!this.last || !icon) return
		const p = this.editor.inputs.getCurrentPagePoint()
		const step = getStampStep(icon)

		let dx = p.x - this.last.x
		let dy = p.y - this.last.y
		let distance = Math.hypot(dx, dy)
		// Si la souris va vite, on rattrape les tampons manqués le long du trajet
		for (let i = 0; i < 200 && distance >= step; i++) {
			const ratio = step / distance
			this.last = { x: this.last.x + dx * ratio, y: this.last.y + dy * ratio }
			this.place(icon, this.last.x, this.last.y)
			dx = p.x - this.last.x
			dy = p.y - this.last.y
			distance = Math.hypot(dx, dy)
		}
	}

	override onPointerUp() {
		this.last = null
	}

	override onCancel() {
		this.last = null
	}

	override onExit() {
		this.last = null
	}
}

// Surligneur (« Stabilo ») :
// - Bouts carrés / plats (strokeLinecap: 'square') pour un tranchant net et droit comme un marqueur biseauté
// - Semi-transparence intégrée (35 %, entre 30 % et 40 %) pour surligner sans masquer les tracés ou le texte
// - Épaisseur large de feutre (24 px par défaut)
// - Verrouillage horizontal/vertical avec la touche Maj enfoncée
export class StabiloTool extends StateNode {
	static override id = 'stabilo'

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
		this.editor.markHistoryStoppingPoint('stabilo-stroke')

		const style = stabiloStyle.get()
		this.editor.createShape({
			id: this.shapeId,
			type: VECTOR_PATH_TYPE,
			x: p.x,
			y: p.y,
			props: {
				stroke: style.stroke,
				strokeEnabled: true,
				strokeOpacity: style.strokeOpacity,
				strokeWidth: style.strokeWidth,
				strokeLinecap: style.strokeLinecap || 'square',
				strokeLinejoin: style.strokeLinejoin || 'round',
				fill: style.fill,
				fillEnabled: false,
				fillOpacity: style.fillOpacity,
				fillRule: 'nonzero',
				blur: style.blur,
				d: pointsToPath(this.points),
			},
		})
	}

	override onPointerMove() {
		if (!this.shapeId) return
		const p = this.editor.inputs.getCurrentPagePoint()
		let x = p.x - this.origin.x
		let y = p.y - this.origin.y

		// Maintien de Maj : contrainte horizontale ou verticale pour tracer des surlignages droits
		if (this.editor.inputs.getShiftKey()) {
			if (Math.abs(x) > Math.abs(y) * 1.5) {
				y = 0
			} else if (Math.abs(y) > Math.abs(x) * 1.5) {
				x = 0
			}
		}

		const last = this.points[this.points.length - 1]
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

// Alias pour compatibilité avec l'identifiant highlighter
export class HighlighterTool extends StabiloTool {
	static override id = 'highlighter'
}
