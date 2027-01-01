import {
	AssetRecordType,
	StateNode,
	type Editor,
	type TLImageShape,
	type TLShapeId,
	atom,
	createShapeId,
	getIndexBelow,
	getIndexBetween,
} from 'tldraw'
import { logDiagnostic } from './debugLogger'
import { isSvgImageShape } from './svgRecolor'
import { VECTOR_PATH_TYPE } from './vectorPath'

export interface PaintBucketStyle {
	color: string
	opacity: number
	tolerance: number
	bleed: number
	contiguous: boolean
}

export const paintBucketStyle = atom<PaintBucketStyle>('paintBucketStyle', {
	color: '#4DABF7',
	opacity: 1,
	tolerance: 32,
	bleed: 2,
	contiguous: true,
})

function hexToRgba(hex: string, alpha01: number): [number, number, number, number] {
	const cleaned = hex.replace('#', '').trim()
	const full =
		cleaned.length === 3
			? cleaned
					.split('')
					.map((c) => c + c)
					.join('')
			: cleaned.padEnd(6, '0').slice(0, 6)
	const r = parseInt(full.slice(0, 2), 16) || 0
	const g = parseInt(full.slice(2, 4), 16) || 0
	const b = parseInt(full.slice(4, 6), 16) || 0
	const a = Math.round(Math.min(1, Math.max(0, alpha01)) * 255)
	return [r, g, b, a]
}

function colorDistance(
	data: Uint8ClampedArray,
	idx: number,
	sr: number,
	sg: number,
	sb: number,
	sa: number
): number {
	const dr = data[idx] - sr
	const dg = data[idx + 1] - sg
	const db = data[idx + 2] - sb
	const da = data[idx + 3] - sa
	// Weighted Euclidean distance in RGBA space (0..510)
	return Math.sqrt(dr * dr + dg * dg + db * db + da * da)
}

function luminance(r: number, g: number, b: number, a: number): number {
	if (a < 16) return 255 // transparent acts as bright open background
	return 0.299 * r + 0.587 * g + 0.114 * b
}

/**
 * Run a tolerance-aware flood fill on `sourceData` starting at `(seedX, seedY)`,
 * returning a transparent RGBA ImageData containing ONLY the filled region with
 * optional anti-alias edge bleed compensation to eliminate white halos along strokes.
 */
export function computeFloodFillLayer(
	sourceData: ImageData,
	seedX: number,
	seedY: number,
	options: PaintBucketStyle
): { output: ImageData; filledPixels: number } {
	const { width, height, data } = sourceData
	const sx = Math.max(0, Math.min(width - 1, Math.round(seedX)))
	const sy = Math.max(0, Math.min(height - 1, Math.round(seedY)))
	const total = width * height
	const seedOffset = (sy * width + sx) * 4

	const sr = data[seedOffset]
	const sg = data[seedOffset + 1]
	const sb = data[seedOffset + 2]
	const sa = data[seedOffset + 3]
	const seedLum = luminance(sr, sg, sb, sa)

	// Scale UI tolerance (0..120) smoothly into RGBA Euclidean space
	const maxDist = options.tolerance * 2.1

	const mask = new Uint8Array(total) // 1 = filled, 0 = unfilled
	let filledPixels = 0

	if (options.contiguous) {
		const stack = new Int32Array(total)
		let sp = 0
		const startIdx = sy * width + sx
		mask[startIdx] = 1
		stack[sp++] = startIdx

		while (sp > 0) {
			const idx = stack[--sp]
			filledPixels++
			const x = idx % width
			const y = (idx - x) / width

			if (x > 0 && !mask[idx - 1] && colorDistance(data, (idx - 1) * 4, sr, sg, sb, sa) <= maxDist) {
				mask[idx - 1] = 1
				stack[sp++] = idx - 1
			}
			if (x + 1 < width && !mask[idx + 1] && colorDistance(data, (idx + 1) * 4, sr, sg, sb, sa) <= maxDist) {
				mask[idx + 1] = 1
				stack[sp++] = idx + 1
			}
			if (y > 0 && !mask[idx - width] && colorDistance(data, (idx - width) * 4, sr, sg, sb, sa) <= maxDist) {
				mask[idx - width] = 1
				stack[sp++] = idx - width
			}
			if (y + 1 < height && !mask[idx + width] && colorDistance(data, (idx + width) * 4, sr, sg, sb, sa) <= maxDist) {
				mask[idx + width] = 1
				stack[sp++] = idx + width
			}
		}
	} else {
		for (let i = 0; i < total; i++) {
			if (colorDistance(data, i * 4, sr, sg, sb, sa) <= maxDist) {
				mask[i] = 1
				filledPixels++
			}
		}
	}

	// Anti-alias edge bleed expansion: softly expand into adjacent edge pixels so no white halo remains
	const bleedSteps = Math.max(0, Math.min(4, Math.round(options.bleed)))
	const alphaMap = new Float32Array(total)
	for (let i = 0; i < total; i++) {
		if (mask[i]) alphaMap[i] = 1
	}

	if (bleedSteps > 0 && filledPixels > 0) {
		let frontier = new Uint8Array(mask)
		for (let step = 0; step < bleedSteps; step++) {
			const nextFrontier = new Uint8Array(total)
			const strength = Math.max(0.45, 1 - step * 0.22)

			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const idx = y * width + x
					if (alphaMap[idx] > 0) continue

					const hasFilledNeighbor =
						(x > 0 && frontier[idx - 1]) ||
						(x + 1 < width && frontier[idx + 1]) ||
						(y > 0 && frontier[idx - width]) ||
						(y + 1 < height && frontier[idx + width])
					if (!hasFilledNeighbor) continue

					const o = idx * 4
					const pixLum = luminance(data[o], data[o + 1], data[o + 2], data[o + 3])
					// Expand generously into bright/semi-transparent AA pixels, gently stop at hard ink
					const isSemiTransparent = data[o + 3] < 235
					const isEdgeAA = Math.abs(pixLum - seedLum) < 220 || isSemiTransparent
					const weight = step === 0 ? strength : isEdgeAA ? strength * 0.85 : 0.35
					alphaMap[idx] = Math.min(1, weight)
					nextFrontier[idx] = 1
				}
			}
			frontier = nextFrontier
		}
	}

	const [fr, fg, fb, fa] = hexToRgba(options.color, options.opacity)
	const out = new Uint8ClampedArray(total * 4)
	for (let i = 0; i < total; i++) {
		const w = alphaMap[i]
		if (w <= 0) continue
		const o = i * 4
		out[o] = fr
		out[o + 1] = fg
		out[o + 2] = fb
		out[o + 3] = Math.round(fa * w)
	}

	return {
		output: new ImageData(out, width, height),
		filledPixels,
	}
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image()
		img.crossOrigin = 'anonymous'
		img.onload = () => resolve(img)
		img.onerror = () => reject(new Error('Impossible de charger le SVG sur le canvas hors écran'))
		img.src = src
	})
}

export function isPaintBucketFillShape(editor: Editor, shapeId: TLShapeId): boolean {
	const shape = editor.getShape(shapeId)
	if (!shape || shape.type !== 'image') return false
	const meta = (shape as TLImageShape).meta as Record<string, unknown> | undefined
	return meta?.isPaintBucketFill === true
}

export function removePaintBucketFills(editor: Editor, targetShapeId?: TLShapeId): number {
	const idsToDelete: TLShapeId[] = []
	for (const id of editor.getCurrentPageShapeIds()) {
		const shape = editor.getShape(id)
		if (!shape || shape.type !== 'image') continue
		const meta = shape.meta as Record<string, unknown> | undefined
		if (meta?.isPaintBucketFill !== true) continue
		if (!targetShapeId || meta.paintBucketFillFor === targetShapeId) {
			idsToDelete.push(id)
		}
	}
	if (idsToDelete.length > 0) {
		editor.markHistoryStoppingPoint('paint-bucket-reset')
		editor.deleteShapes(idsToDelete)
		logDiagnostic('paint-bucket', 'info', `Removed ${idsToDelete.length} paint-bucket fill layer(s)`)
	}
	return idsToDelete.length
}

export function countPaintBucketFills(editor: Editor, targetShapeId?: TLShapeId): number {
	let count = 0
	for (const id of editor.getCurrentPageShapeIds()) {
		const shape = editor.getShape(id)
		if (!shape || shape.type !== 'image') continue
		const meta = shape.meta as Record<string, unknown> | undefined
		if (meta?.isPaintBucketFill !== true) continue
		if (!targetShapeId || meta.paintBucketFillFor === targetShapeId) count++
	}
	return count
}

function getSvgViewBoxDims(svgMarkup: string): { w: number; h: number } | null {
	const match = svgMarkup.match(/viewBox\s*=\s*["']\s*([^"']+)\s*["']/i)
	if (!match) return null
	const nums = match[1].trim().split(/[\s,]+/).map(Number)
	if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
		return { w: nums[2], h: nums[3] }
	}
	return null
}

async function applyPaintBucketAtPoint(editor: Editor, pagePoint: { x: number; y: number }) {
	const style = paintBucketStyle.get()
	const allSorted = editor.getCurrentPageShapesSorted()
	const pageShapes = allSorted.filter((s) => !isPaintBucketFillShape(editor, s.id))

	if (pageShapes.length === 0) {
		logDiagnostic('paint-bucket', 'warn', 'No target shape on canvas for Paint Bucket fill')
		return
	}

	// Find all fillable/strokeable shapes whose bounds contain the click point
	// (including grouped children via leaf shapes so overlapping strokes + SVGs compose together)
	const hitShapes = pageShapes.filter((s) => {
		if (s.type === 'group') return false
		if (
			s.type === VECTOR_PATH_TYPE ||
			s.type === 'draw' ||
			s.type === 'geo' ||
			s.type === 'line' ||
			isSvgImageShape(editor, s)
		) {
			const b = editor.getShapePageBounds(s.id)
			return b !== undefined && b.w > 0 && b.h > 0 && b.containsPoint(pagePoint)
		}
		return false
	})

	// If the user clicked slightly outside a bounding box inside a cluster of open strokes,
	// fall back to all drawable shapes on the page.
	const targetShapes =
		hitShapes.length > 0
			? (() => {
					// Expand hit set to include any sibling shape that overlaps the union of hit bounds
					let minX = Infinity
					let minY = Infinity
					let maxX = -Infinity
					let maxY = -Infinity
					for (const s of hitShapes) {
						const b = editor.getShapePageBounds(s.id)
						if (!b) continue
						minX = Math.min(minX, b.minX)
						minY = Math.min(minY, b.minY)
						maxX = Math.max(maxX, b.maxX)
						maxY = Math.max(maxY, b.maxY)
					}
					return pageShapes.filter((s) => {
						if (s.type === 'group') return false
						if (
							!(
								s.type === VECTOR_PATH_TYPE ||
								s.type === 'draw' ||
								s.type === 'geo' ||
								s.type === 'line' ||
								isSvgImageShape(editor, s)
							)
						) {
							return false
						}
						const b = editor.getShapePageBounds(s.id)
						if (!b || b.w <= 0 || b.h <= 0) return false
						return b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY
					})
				})()
			: pageShapes.filter((s) => {
					if (s.type === 'group') return false
					if (
						s.type === VECTOR_PATH_TYPE ||
						s.type === 'draw' ||
						s.type === 'geo' ||
						s.type === 'line' ||
						isSvgImageShape(editor, s)
					) {
						const b = editor.getShapePageBounds(s.id)
						return b !== undefined && b.w > 0 && b.h > 0
					}
					return false
				})

	if (targetShapes.length === 0) {
		logDiagnostic('paint-bucket', 'warn', 'No drawable target shape found for Paint Bucket fill')
		return
	}

	// Single unrotated, uncropped SVG image can be rasterized directly from its asset src;
	// multi-shape/overlapping/rotated/cropped targets go through tldraw's getSvgString for exact alignment.
	const singleShape = targetShapes.length === 1 ? targetShapes[0] : null
	const singleSvgImage =
		singleShape &&
		isSvgImageShape(editor, singleShape) &&
		Math.abs(singleShape.rotation) < 0.0001 &&
		!singleShape.props.crop
			? singleShape
			: null

	let renderBounds: { x: number; y: number; w: number; h: number }
	let svgDataSrc: string
	const linkTargetId: TLShapeId = targetShapes[0].id
	const targetIdSet = new Set<TLShapeId>(targetShapes.map((s) => s.id))

	if (singleSvgImage) {
		const asset = editor.getAsset(singleSvgImage.props.assetId!)
		if (!asset || asset.type !== 'image' || !asset.props.src) return
		const bounds = editor.getShapePageBounds(singleSvgImage.id)
		if (!bounds || bounds.w <= 0 || bounds.h <= 0) return
		renderBounds = { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }
		svgDataSrc = asset.props.src
	} else {
		const pad = 12
		const svgResult = await editor.getSvgString(
			targetShapes.map((s) => s.id),
			{ background: false, padding: pad }
		)
		if (!svgResult?.svg || !svgResult.width || !svgResult.height) {
			logDiagnostic('paint-bucket', 'warn', 'Unable to serialize shapes for Paint Bucket rasterization')
			return
		}

		// Compute union bounds and align exactly with the serialized SVG viewBox / width / height
		let minX = Infinity
		let minY = Infinity
		let maxX = -Infinity
		let maxY = -Infinity
		for (const s of targetShapes) {
			const b = editor.getShapePageBounds(s.id)
			if (!b) continue
			if (b.minX < minX) minX = b.minX
			if (b.minY < minY) minY = b.minY
			if (b.maxX > maxX) maxX = b.maxX
			if (b.maxY > maxY) maxY = b.maxY
		}
		const vbDims = getSvgViewBoxDims(svgResult.svg)
		const outW = vbDims?.w ?? svgResult.width
		const outH = vbDims?.h ?? svgResult.height
		const cx = (minX + maxX) / 2
		const cy = (minY + maxY) / 2
		renderBounds = {
			x: cx - outW / 2,
			y: cy - outH / 2,
			w: Math.max(1, outW),
			h: Math.max(1, outH),
		}
		svgDataSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgResult.svg)}`
	}

	const maxSide = 1600
	const scale = Math.min(2, maxSide / Math.max(renderBounds.w, renderBounds.h))
	const canvasW = Math.max(4, Math.round(renderBounds.w * scale))
	const canvasH = Math.max(4, Math.round(renderBounds.h * scale))

	const seedX = ((pagePoint.x - renderBounds.x) / renderBounds.w) * canvasW
	const seedY = ((pagePoint.y - renderBounds.y) / renderBounds.h) * canvasH
	if (seedX < 0 || seedY < 0 || seedX >= canvasW || seedY >= canvasH) {
		logDiagnostic('paint-bucket', 'info', 'Click outside target bounds — skipped flood fill')
		return
	}

	const img = await loadImageElement(svgDataSrc)
	const offscreen = document.createElement('canvas')
	offscreen.width = canvasW
	offscreen.height = canvasH
	const ctx = offscreen.getContext('2d', { willReadFrequently: true })
	if (!ctx) return

	ctx.clearRect(0, 0, canvasW, canvasH)

	// Composite existing Paint Bucket fills for the target shape(s) underneath the strokes
	// so adjacent loops respect existing boundaries and re-filling a loop works cleanly.
	const existingFills = allSorted.filter((s): s is TLImageShape => {
		if (s.type !== 'image') return false
		const meta = s.meta as Record<string, unknown> | undefined
		return meta?.isPaintBucketFill === true && targetIdSet.has(meta.paintBucketFillFor as TLShapeId)
	})
	for (const fillShape of existingFills) {
		const fillAssetId = fillShape.props.assetId
		if (!fillAssetId) continue
		const fillAsset = editor.getAsset(fillAssetId)
		if (!fillAsset || fillAsset.type !== 'image' || !fillAsset.props.src) continue
		try {
			const fillImg = await loadImageElement(fillAsset.props.src)
			const fb = editor.getShapePageBounds(fillShape.id)
			if (!fb) continue
			const dx = ((fb.x - renderBounds.x) / renderBounds.w) * canvasW
			const dy = ((fb.y - renderBounds.y) / renderBounds.h) * canvasH
			const dw = (fb.w / renderBounds.w) * canvasW
			const dh = (fb.h / renderBounds.h) * canvasH
			ctx.drawImage(fillImg, dx, dy, dw, dh)
		} catch {
			// Skip unreadable previous fill overlay gracefully
		}
	}

	ctx.drawImage(img, 0, 0, canvasW, canvasH)

	let sourceImageData: ImageData
	try {
		sourceImageData = ctx.getImageData(0, 0, canvasW, canvasH)
	} catch (error) {
		logDiagnostic(
			'paint-bucket',
			'error',
			'Canvas tainted (external or file:// reference inside SVG blocked pixel read)',
			error
		)
		return
	}

	const { output, filledPixels } = computeFloodFillLayer(sourceImageData, seedX, seedY, style)
	if (filledPixels === 0) {
		logDiagnostic('paint-bucket', 'warn', 'Flood fill matched 0 pixels at clicked point')
		return
	}

	// Render pure fill region to a transparent PNG
	const fillCanvas = document.createElement('canvas')
	fillCanvas.width = canvasW
	fillCanvas.height = canvasH
	const fillCtx = fillCanvas.getContext('2d')
	if (!fillCtx) return
	fillCtx.putImageData(output, 0, 0)
	const pngDataUrl = fillCanvas.toDataURL('image/png')

	// Compute a z-index positioned directly behind the lowest target shape on the current page
	const pageId = editor.getCurrentPageId()
	const topLevelIds = targetShapes.map((s) => {
		let cur = s
		while (cur.parentId !== pageId) {
			const parent = editor.getShape(cur.parentId)
			if (!parent) break
			cur = parent
		}
		return cur.id
	})
	const lowestTopLevelIdx = allSorted.findIndex((s) => topLevelIds.includes(s.id))
	const insertIndex = (() => {
		if (lowestTopLevelIdx < 0) return undefined
		const lowest = allSorted[lowestTopLevelIdx]
		const prevSibling = allSorted
			.slice(0, lowestTopLevelIdx)
			.reverse()
			.find((s) => s.parentId === lowest.parentId)
		return prevSibling ? getIndexBetween(prevSibling.index, lowest.index) : getIndexBelow(lowest.index)
	})()

	const assetId = AssetRecordType.createId()
	const fillShapeId = createShapeId()

	editor.markHistoryStoppingPoint('paint-bucket-fill')
	editor.run(() => {
		editor.createAssets([
			{
				id: assetId,
				type: 'image',
				typeName: 'asset',
				props: {
					name: 'paint-bucket-fill.png',
					src: pngDataUrl,
					w: canvasW,
					h: canvasH,
					mimeType: 'image/png',
					isAnimated: false,
				},
				meta: { isPaintBucketFill: true },
			},
		])
		editor.createShape({
			id: fillShapeId,
			type: 'image',
			x: renderBounds.x,
			y: renderBounds.y,
			...(insertIndex ? { index: insertIndex } : {}),
			props: {
				assetId,
				w: renderBounds.w,
				h: renderBounds.h,
			},
			meta: {
				isPaintBucketFill: true,
				paintBucketFillFor: linkTargetId,
				fillColor: style.color,
				tolerance: style.tolerance,
				bleed: style.bleed,
			},
		})
		if (!insertIndex) {
			editor.sendToBack([fillShapeId])
		}
	})

	logDiagnostic('paint-bucket', 'event', `Paint Bucket filled ${filledPixels} px (${style.color})`, {
		targetCount: targetShapes.length,
		targetShapeId: linkTargetId,
		tolerance: style.tolerance,
		bleed: style.bleed,
		contiguous: style.contiguous,
		canvas: `${canvasW}x${canvasH}`,
	})
}

export class PaintBucketTool extends StateNode {
	static override id = 'paint-bucket'
	private isFilling = false

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	override onPointerDown() {
		if (this.isFilling) return
		const pagePoint = this.editor.inputs.getCurrentPagePoint()
		this.isFilling = true
		void applyPaintBucketAtPoint(this.editor, { x: pagePoint.x, y: pagePoint.y })
			.catch((error) => {
				logDiagnostic('paint-bucket', 'error', 'Paint Bucket fill failed', error)
			})
			.finally(() => {
				this.isFilling = false
			})
	}
}
