import {
	AssetRecordType,
	type Editor,
	StateNode,
	type TLAssetId,
	type TLImageShape,
	type TLShapeId,
	createShapeId,
} from 'tldraw'
import { penStyle } from './vectorPath'

// L'aérosol est un vrai rendu bitmap (comme une bombe de peinture), pas des tracés vectoriels :
// on dessine des petites touches floues (dégradé radial, faible opacité) qui s'accumulent,
// puis on transforme le résultat en image PNG posée sur le canvas.

interface Dab {
	x: number
	y: number
	radius: number
}

// Une "touche" de spray : un halo doux (dégradé radial, sans bord net) et, une touche sur deux,
// un petit postillon plus net à côté — c'est ce grain qui donne l'aspect « peinture en bombe »
// plutôt qu'un dégradé lisse. De nombreuses touches se superposent pour former le nuage final.
function paintDab(ctx: CanvasRenderingContext2D, dab: Dab, rgb: string, alpha: number) {
	const jx = dab.x + (Math.random() - 0.5) * dab.radius * 0.5
	const jy = dab.y + (Math.random() - 0.5) * dab.radius * 0.5
	const r = dab.radius * (0.95 + Math.random() * 0.35)
	const gradient = ctx.createRadialGradient(jx, jy, 0, jx, jy, r)
	gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`)
	gradient.addColorStop(0.45, `rgba(${rgb}, ${alpha * 0.6})`)
	gradient.addColorStop(1, `rgba(${rgb}, 0)`)
	ctx.fillStyle = gradient
	ctx.beginPath()
	ctx.arc(jx, jy, r, 0, Math.PI * 2)
	ctx.fill()

	if (Math.random() < 0.45) {
		const gx = dab.x + (Math.random() - 0.5) * dab.radius * 2.4
		const gy = dab.y + (Math.random() - 0.5) * dab.radius * 2.4
		const gr = dab.radius * (0.05 + Math.random() * 0.09)
		ctx.fillStyle = `rgba(${rgb}, ${0.3 + Math.random() * 0.35})`
		ctx.beginPath()
		ctx.arc(gx, gy, gr, 0, Math.PI * 2)
		ctx.fill()
	}
}

function hexToRgb(hex: string): string {
	const n = parseInt(hex.slice(1), 16)
	return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

// Oversampling : on peint en interne à cette échelle pour un rendu net, puis l'image
// est posée sur le canvas à sa taille réelle (en unités de page), indépendamment du zoom.
const SUPERSAMPLE = 2
const PADDING_FACTOR = 3
const SPRAY_ALPHA = 0.16

export class SprayTool extends StateNode {
	static override id = 'spray'

	private origin = { x: 0, y: 0 }
	private dabs: Dab[] = []
	private last: { x: number; y: number } = { x: 0, y: 0 }
	private radius = 8
	private idleTimer: number | null = null

	// Aperçu léger pendant qu'on dessine : un <canvas> superposé à l'écran, en coordonnées écran
	private previewCanvas: HTMLCanvasElement | null = null
	private previewCtx: CanvasRenderingContext2D | null = null

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	override onExit() {
		this.removePreview()
	}

	private setupPreview() {
		const bounds = this.editor.getViewportScreenBounds()
		const canvas = document.createElement('canvas')
		canvas.width = bounds.width
		canvas.height = bounds.height
		canvas.style.cssText = `position:fixed;left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px;pointer-events:none;z-index:400;`
		document.body.appendChild(canvas)
		this.previewCanvas = canvas
		this.previewCtx = canvas.getContext('2d')
	}

	private removePreview() {
		this.previewCanvas?.remove()
		this.previewCanvas = null
		this.previewCtx = null
	}

	private previewDab(pagePoint: { x: number; y: number }) {
		if (!this.previewCtx) return
		const screen = this.editor.pageToScreen(pagePoint)
		const bounds = this.editor.getViewportScreenBounds()
		const zoom = this.editor.getZoomLevel()
		const style = penStyle.get()
		paintDab(
			this.previewCtx,
			{ x: screen.x - bounds.x, y: screen.y - bounds.y, radius: this.radius * zoom },
			hexToRgb(style.stroke),
			SPRAY_ALPHA * style.strokeOpacity
		)
	}

	private recordDab(x: number, y: number) {
		this.dabs.push({ x, y, radius: this.radius })
		this.previewDab({ x: this.origin.x + x, y: this.origin.y + y })
	}

	override onPointerDown() {
		const p = this.editor.inputs.getCurrentPagePoint()
		this.origin = { x: p.x, y: p.y }
		this.dabs = []
		this.last = { x: 0, y: 0 }
		this.radius = Math.max(3, penStyle.get().strokeWidth * 4)
		this.setupPreview()

		// Une petite rafale au premier clic, comme un vrai jet qui démarre
		for (let i = 0; i < 6; i++) this.recordDab(0, 0)

		// Tant que le clic est maintenu sans bouger, la peinture continue de s'accumuler
		this.idleTimer = window.setInterval(() => this.recordDab(this.last.x, this.last.y), 45)
	}

	override onPointerMove() {
		if (!this.previewCanvas) return
		const p = this.editor.inputs.getCurrentPagePoint()
		const x = p.x - this.origin.x
		const y = p.y - this.origin.y
		const dist = Math.hypot(x - this.last.x, y - this.last.y)
		const spacing = Math.max(1.2, this.radius * 0.15)

		if (dist < 0.5) return
		const steps = Math.min(160, Math.max(1, Math.round(dist / spacing)))
		for (let i = 1; i <= steps; i++) {
			const t = i / steps
			this.recordDab(this.last.x + (x - this.last.x) * t, this.last.y + (y - this.last.y) * t)
		}
		this.last = { x, y }
	}

	override onPointerUp() {
		this.finish()
	}

	override onCancel() {
		this.dabs = []
		this.finish()
	}

	private finish() {
		if (this.idleTimer !== null) {
			window.clearInterval(this.idleTimer)
			this.idleTimer = null
		}
		this.removePreview()
		if (this.dabs.length > 0) createSprayShape(this.editor, this.origin, this.dabs, penStyle.get().stroke)
		this.dabs = []
	}
}

// Construit l'image finale (bitmap net, en unités de page) et la pose sur le canvas
function createSprayShape(
	editor: Editor,
	origin: { x: number; y: number },
	dabs: Dab[],
	color: string
) {
	const pad = Math.max(...dabs.map((d) => d.radius)) * PADDING_FACTOR
	const minX = Math.min(...dabs.map((d) => d.x)) - pad
	const minY = Math.min(...dabs.map((d) => d.y)) - pad
	const maxX = Math.max(...dabs.map((d) => d.x)) + pad
	const maxY = Math.max(...dabs.map((d) => d.y)) + pad
	const width = Math.max(1, maxX - minX)
	const height = Math.max(1, maxY - minY)

	const canvas = document.createElement('canvas')
	canvas.width = Math.round(width * SUPERSAMPLE)
	canvas.height = Math.round(height * SUPERSAMPLE)
	const ctx = canvas.getContext('2d')
	if (!ctx) return
	const rgb = hexToRgb(color)
	const alpha = SPRAY_ALPHA * penStyle.get().strokeOpacity

	for (const dab of dabs) {
		paintDab(
			ctx,
			{ x: (dab.x - minX) * SUPERSAMPLE, y: (dab.y - minY) * SUPERSAMPLE, radius: dab.radius * SUPERSAMPLE },
			rgb,
			alpha
		)
	}

	const dataUrl = canvas.toDataURL('image/png')
	const assetId: TLAssetId = AssetRecordType.createId()
	const shapeId: TLShapeId = createShapeId()

	editor.markHistoryStoppingPoint('spray')
	editor.createAssets([
		{
			id: assetId,
			typeName: 'asset',
			type: 'image',
			props: {
				w: canvas.width,
				h: canvas.height,
				name: 'aerosol.png',
				isAnimated: false,
				mimeType: 'image/png',
				src: dataUrl,
			},
			meta: {},
		},
	])
	editor.createShape<TLImageShape>({
		id: shapeId,
		type: 'image',
		x: origin.x + minX,
		y: origin.y + minY,
		props: {
			w: width,
			h: height,
			assetId,
			url: '',
			crop: null,
			flipX: false,
			flipY: false,
			playing: true,
			altText: '',
		},
	})
	editor.select(shapeId)
}