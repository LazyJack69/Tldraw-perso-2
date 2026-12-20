import { getStroke } from 'perfect-freehand'
import type { PathPoint } from './vectorPath'

const round = (n: number) => Math.round(n * 100) / 100

// Transforme le contour calculé par perfect-freehand en tracé SVG fermé et lisse
export function outlineToPath(outline: number[][]): string {
	const len = outline.length
	if (len < 4) return ''
	const mid = (a: number, b: number) => round((a + b) / 2)
	let d = `M${round(outline[0][0])} ${round(outline[0][1])}Q${round(outline[1][0])} ${round(outline[1][1])} ${mid(outline[1][0], outline[2][0])} ${mid(outline[1][1], outline[2][1])}T`
	for (let i = 2; i < len - 1; i++) {
		d += `${mid(outline[i][0], outline[i + 1][0])} ${mid(outline[i][1], outline[i + 1][1])} `
	}
	return d.trimEnd() + 'Z'
}

// Petit disque, pour un simple clic
function dot(p: PathPoint, radius: number): string {
	const r = round(Math.max(radius, 0.25))
	return `M${round(p.x - r)} ${round(p.y)}A${r} ${r} 0 1 0 ${round(p.x + r)} ${round(p.y)}A${r} ${r} 0 1 0 ${round(p.x - r)} ${round(p.y)}Z`
}

// Pinceau classique : le trait s'affine quand la souris va vite (comme un vrai pinceau)
export function classicBrushPath(points: PathPoint[], width: number): string {
	const size = width * 3
	if (points.length < 2) return dot(points[0], size / 2)
	const outline = getStroke(
		points.map((p) => [p.x, p.y]),
		{ size, thinning: 0.6, smoothing: 0.6, streamline: 0.5, simulatePressure: true }
	)
	return outlineToPath(outline) || dot(points[0], size / 2)
}

// Plume : plume à bec plat, orientée à 45°. Le trait est épais quand on dessine perpendiculairement
// au bec, et fin quand on dessine dans le sens du bec (l'effet calligraphie).
const NIB_ANGLE = -Math.PI / 4

export function quillPath(points: PathPoint[], width: number): string {
	const size = width * 3
	if (points.length < 2) return dot(points[0], size / 2)

	let pressure = 0.5
	const input = points.map((p, i) => {
		const from = points[Math.max(0, i - 4)]
		const dx = p.x - from.x
		const dy = p.y - from.y
		if (Math.hypot(dx, dy) > 0.5) {
			const raw = 0.12 + 0.88 * Math.abs(Math.sin(Math.atan2(dy, dx) - NIB_ANGLE))
			pressure = pressure * 0.6 + raw * 0.4
		}
		return [p.x, p.y, pressure]
	})

	const outline = getStroke(input, {
		size,
		thinning: 1,
		smoothing: 0.6,
		streamline: 0.4,
		simulatePressure: false,
		easing: (t) => t,
	})
	return outlineToPath(outline) || dot(points[0], size / 2)
}

// ---------------------------------------------------------------------------
// Aérosol : des petits points répartis autour du curseur (plus denses au centre)
// ---------------------------------------------------------------------------
const round1 = (n: number) => Math.round(n * 10) / 10

// Nombre aléatoire suivant une loi normale (Box-Muller)
function gaussian(): number {
	const u = 1 - Math.random()
	const v = Math.random()
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// `count` points autour de (cx, cy), pour un jet de diamètre `size`.
// Chaque point est un mini-segment de longueur nulle : avec des bouts de trait ronds, il s'affiche en rond.
export function sprayBurst(cx: number, cy: number, size: number, count: number): string {
	const spread = size * 0.25
	let d = ''
	for (let i = 0; i < count; i++) {
		d += `M${round1(cx + gaussian() * spread)} ${round1(cy + gaussian() * spread)}h0`
	}
	return d
}