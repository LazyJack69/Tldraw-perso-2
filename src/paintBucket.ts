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

export interface PaintBucketFillLayer {
	id: TLShapeId
	targetShapeId: TLShapeId | undefined
	color: string
	opacity: number
	tolerance: number
	bleed: number
	contiguous: boolean
	isExterior: boolean
	borderPixels: number
	hidden: boolean
}

export interface BackgroundRemovalResult {
	removedLayers: number
	cleanedLayers: number
	removedPixels: number
	cleanedEdgePixels: number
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
): { output: ImageData; filledPixels: number; isExterior: boolean; borderPixels: number } {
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

	let borderPixels = 0
	for (let x = 0; x < width; x++) {
		if (mask[x]) borderPixels++
		if (height > 1 && mask[(height - 1) * width + x]) borderPixels++
	}
	for (let y = 1; y < height - 1; y++) {
		if (mask[y * width]) borderPixels++
		if (width > 1 && mask[y * width + (width - 1)]) borderPixels++
	}

	return {
		output: new ImageData(out, width, height),
		filledPixels,
		isExterior: borderPixels > 0,
		borderPixels,
	}
}

function rgbDistance(
	data: Uint8ClampedArray,
	idx: number,
	tr: number,
	tg: number,
	tb: number
): number {
	const dr = data[idx] - tr
	const dg = data[idx + 1] - tg
	const db = data[idx + 2] - tb
	return Math.sqrt(dr * dr + dg * dg + db * db)
}

/**
 * Remove an exterior background color starting from all 4 canvas borders and apply
 * a 2-pass anti-alias / color-bleed decontamination cleanup along the outer stroke edge,
 * leaving interior regions untouched.
 */
export function stripExteriorColorWithHaloCleanup(
	sourceData: ImageData,
	bgHex: string,
	tolerance: number
): {
	output: ImageData
	removedPixels: number
	cleanedEdgePixels: number
	remainingOpaquePixels: number
} {
	const { width, height, data } = sourceData
	const total = width * height
	const [br, bg, bb] = hexToRgba(bgHex, 1)
	const maxDist = Math.max(12, tolerance * 2.1)
	const edgeMaxDist = Math.max(maxDist * 1.95, 110)

	const removedMask = new Uint8Array(total)
	const stack = new Int32Array(total)
	let sp = 0
	let removedPixels = 0

	const trySeed = (idx: number) => {
		if (removedMask[idx]) return
		const o = idx * 4
		const a = data[o + 3]
		if (a <= 12 || rgbDistance(data, o, br, bg, bb) <= maxDist) {
			removedMask[idx] = 1
			stack[sp++] = idx
		}
	}

	for (let x = 0; x < width; x++) {
		trySeed(x)
		if (height > 1) trySeed((height - 1) * width + x)
	}
	for (let y = 1; y < height - 1; y++) {
		trySeed(y * width)
		if (width > 1) trySeed(y * width + (width - 1))
	}

	while (sp > 0) {
		const idx = stack[--sp]
		const o = idx * 4
		if (data[o + 3] > 0) removedPixels++

		const x = idx % width
		const y = (idx - x) / width

		if (x > 0) trySeed(idx - 1)
		if (x + 1 < width) trySeed(idx + 1)
		if (y > 0) trySeed(idx - width)
		if (y + 1 < height) trySeed(idx + width)
	}

	const out = new Uint8ClampedArray(data)
	for (let i = 0; i < total; i++) {
		if (removedMask[i]) {
			const o = i * 4
			out[o] = 0
			out[o + 1] = 0
			out[o + 2] = 0
			out[o + 3] = 0
		}
	}

	// Anti-alias & bleed halo cleanup along surviving border pixels (2 rings)
	let cleanedEdgePixels = 0
	let frontier = new Uint8Array(removedMask)
	for (let step = 0; step < 2; step++) {
		const nextFrontier = new Uint8Array(total)
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const idx = y * width + x
				if (removedMask[idx]) continue
				const o = idx * 4
				const a = out[o + 3]
				if (a === 0) continue

				const touchesRemoved =
					(x > 0 && frontier[idx - 1]) ||
					(x + 1 < width && frontier[idx + 1]) ||
					(y > 0 && frontier[idx - width]) ||
					(y + 1 < height && frontier[idx + width])
				if (!touchesRemoved) continue

				const dist = rgbDistance(out, o, br, bg, bb)
				if (dist <= maxDist) {
					out[o] = 0
					out[o + 1] = 0
					out[o + 2] = 0
					out[o + 3] = 0
					removedMask[idx] = 1
					nextFrontier[idx] = 1
					removedPixels++
					cleanedEdgePixels++
				} else if (dist <= edgeMaxDist) {
					const t = Math.max(0, Math.min(1, (dist - maxDist) / (edgeMaxDist - maxDist)))
					const alphaMix = Math.max(0.22, t)
					const nr = Math.round(Math.max(0, Math.min(255, (out[o] - (1 - alphaMix) * br) / alphaMix)))
					const ng = Math.round(Math.max(0, Math.min(255, (out[o + 1] - (1 - alphaMix) * bg) / alphaMix)))
					const nb = Math.round(Math.max(0, Math.min(255, (out[o + 2] - (1 - alphaMix) * bb) / alphaMix)))
					const atten = a < 245 ? t * t : Math.min(1, 0.25 + 0.75 * t)
					out[o] = nr
					out[o + 1] = ng
					out[o + 2] = nb
					out[o + 3] = Math.round(a * atten)
					nextFrontier[idx] = 1
					cleanedEdgePixels++
				}
			}
		}
		frontier = nextFrontier
	}

	let remainingOpaquePixels = 0
	for (let i = 0; i < total; i++) {
		if (out[i * 4 + 3] > 8) remainingOpaquePixels++
	}

	return {
		output: new ImageData(out, width, height),
		removedPixels,
		cleanedEdgePixels,
		remainingOpaquePixels,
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

export function getPaintBucketFillLayers(
	editor: Editor,
	targetShapeId?: TLShapeId
): PaintBucketFillLayer[] {
	const layers: PaintBucketFillLayer[] = []
	for (const shape of editor.getCurrentPageShapesSorted()) {
		if (shape.type !== 'image') continue
		const meta = shape.meta as Record<string, unknown> | undefined
		if (meta?.isPaintBucketFill !== true) continue
		const fillFor = meta.paintBucketFillFor as TLShapeId | undefined
		if (targetShapeId && fillFor !== targetShapeId) continue
		layers.push({
			id: shape.id,
			targetShapeId: fillFor,
			color: typeof meta.fillColor === 'string' ? meta.fillColor : '#4DABF7',
			opacity:
				typeof meta.fillOpacity === 'number' && Number.isFinite(meta.fillOpacity)
					? meta.fillOpacity
					: shape.opacity > 0
						? shape.opacity
						: 1,
			tolerance:
				typeof meta.tolerance === 'number' && Number.isFinite(meta.tolerance)
					? meta.tolerance
					: 32,
			bleed: typeof meta.bleed === 'number' && Number.isFinite(meta.bleed) ? meta.bleed : 0,
			contiguous: typeof meta.contiguous === 'boolean' ? meta.contiguous : true,
			isExterior: meta.isExterior === true,
			borderPixels:
				typeof meta.borderPixels === 'number' && Number.isFinite(meta.borderPixels)
					? meta.borderPixels
					: 0,
			hidden: meta.hidden === true,
		})
	}
	return layers
}

export function togglePaintBucketFillVisibility(editor: Editor, fillShapeId: TLShapeId): boolean {
	const shape = editor.getShape(fillShapeId)
	if (!shape || shape.type !== 'image') return false
	const meta = (shape.meta as Record<string, unknown> | undefined) ?? {}
	if (meta.isPaintBucketFill !== true) return false
	const nextHidden = meta.hidden !== true
	const storedOpacity =
		typeof meta.fillOpacity === 'number' && Number.isFinite(meta.fillOpacity)
			? meta.fillOpacity
			: shape.opacity > 0
				? shape.opacity
				: 1
	editor.markHistoryStoppingPoint('paint-bucket-toggle-layer')
	editor.updateShape({
		id: fillShapeId,
		type: 'image',
		opacity: nextHidden ? 0 : storedOpacity,
		meta: {
			...meta,
			fillOpacity: storedOpacity,
			hidden: nextHidden,
		},
	})
	logDiagnostic(
		'paint-bucket',
		'info',
		`${nextHidden ? 'Hidden' : 'Shown'} paint-bucket fill layer ${fillShapeId}`
	)
	return nextHidden
}

export function removePaintBucketFillById(editor: Editor, fillShapeId: TLShapeId): boolean {
	if (!isPaintBucketFillShape(editor, fillShapeId)) return false
	editor.markHistoryStoppingPoint('paint-bucket-delete-layer')
	editor.deleteShapes([fillShapeId])
	logDiagnostic('paint-bucket', 'info', `Deleted paint-bucket fill layer ${fillShapeId}`)
	return true
}

export function removeExteriorPaintBucketFills(
	editor: Editor,
	targetShapeId?: TLShapeId
): number {
	const idsToDelete = getPaintBucketFillLayers(editor, targetShapeId)
		.filter((layer) => layer.isExterior)
		.map((layer) => layer.id)

	if (idsToDelete.length > 0) {
		editor.markHistoryStoppingPoint('paint-bucket-remove-bg')
		editor.deleteShapes(idsToDelete)
		logDiagnostic(
			'paint-bucket',
			'event',
			`Removed ${idsToDelete.length} exterior background fill layer(s)`
		)
	}
	return idsToDelete.length
}

/**
 * Remove matching exterior background pixels from paint-bucket fill layers (including legacy layers
 * created before `isExterior` tracking) with a 2-pass anti-alias halo cleanup.
 * Interior fill layers whose border does not match `bgColor` are preserved intact.
 */
export async function eraseBackgroundColorFromFills(
	editor: Editor,
	bgColor: string,
	tolerance: number,
	targetShapeId?: TLShapeId
): Promise<BackgroundRemovalResult> {
	const layers = getPaintBucketFillLayers(editor, targetShapeId)
	const idsToDelete: TLShapeId[] = []
	const updates: Array<{
		id: TLShapeId
		oldMeta: Record<string, unknown>
		pngDataUrl: string
		w: number
		h: number
	}> = []
	let totalRemovedPixels = 0
	let totalCleanedEdgePixels = 0

	for (const layer of layers) {
		const shape = editor.getShape(layer.id)
		if (!shape || shape.type !== 'image' || !shape.props.assetId) continue
		const asset = editor.getAsset(shape.props.assetId)
		if (!asset || asset.type !== 'image' || !asset.props.src) continue

		try {
			const img = await loadImageElement(asset.props.src)
			const w = Math.max(1, img.naturalWidth || Math.round(asset.props.w || shape.props.w))
			const h = Math.max(1, img.naturalHeight || Math.round(asset.props.h || shape.props.h))
			const canvas = document.createElement('canvas')
			canvas.width = w
			canvas.height = h
			const ctx = canvas.getContext('2d', { willReadFrequently: true })
			if (!ctx) continue
			ctx.clearRect(0, 0, w, h)
			ctx.drawImage(img, 0, 0, w, h)

			let imgData: ImageData
			try {
				imgData = ctx.getImageData(0, 0, w, h)
			} catch {
				continue
			}

			const cleaned = stripExteriorColorWithHaloCleanup(imgData, bgColor, tolerance)
			if (cleaned.removedPixels === 0 && cleaned.cleanedEdgePixels === 0) continue

			totalRemovedPixels += cleaned.removedPixels
			totalCleanedEdgePixels += cleaned.cleanedEdgePixels

			if (cleaned.remainingOpaquePixels === 0) {
				idsToDelete.push(layer.id)
			} else {
				ctx.clearRect(0, 0, w, h)
				ctx.putImageData(cleaned.output, 0, 0)
				updates.push({
					id: layer.id,
					oldMeta: (shape.meta as Record<string, unknown> | undefined) ?? {},
					pngDataUrl: canvas.toDataURL('image/png'),
					w,
					h,
				})
			}
		} catch {
			// Skip unreadable fill layer asset
		}
	}

	if (idsToDelete.length > 0 || updates.length > 0) {
		editor.markHistoryStoppingPoint('paint-bucket-erase-bg-color')
		editor.run(() => {
			if (idsToDelete.length > 0) {
				editor.deleteShapes(idsToDelete)
			}
			for (const upd of updates) {
				const newAssetId = AssetRecordType.createId()
				editor.createAssets([
					{
						id: newAssetId,
						type: 'image',
						typeName: 'asset',
						props: {
							name: 'paint-bucket-fill-cleaned.png',
							src: upd.pngDataUrl,
							w: upd.w,
							h: upd.h,
							mimeType: 'image/png',
							isAnimated: false,
						},
						meta: { isPaintBucketFill: true },
					},
				])
				editor.updateShape({
					id: upd.id,
					type: 'image',
					props: { assetId: newAssetId },
					meta: {
						...upd.oldMeta,
						isExterior: false,
						borderPixels: 0,
					},
				})
			}
		})
		logDiagnostic(
			'paint-bucket',
			'event',
			`Background color ${bgColor} erased (${idsToDelete.length} deleted, ${updates.length} cleaned, ${totalRemovedPixels} px removed, ${totalCleanedEdgePixels} edge px cleaned)`
		)
	}

	return {
		removedLayers: idsToDelete.length,
		cleanedLayers: updates.length,
		removedPixels: totalRemovedPixels,
		cleanedEdgePixels: totalCleanedEdgePixels,
	}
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
		return (
			meta?.isPaintBucketFill === true &&
			meta?.hidden !== true &&
			targetIdSet.has(meta.paintBucketFillFor as TLShapeId)
		)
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

	const { output, filledPixels, isExterior, borderPixels } = computeFloodFillLayer(
		sourceImageData,
		seedX,
		seedY,
		style
	)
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
				fillOpacity: style.opacity,
				tolerance: style.tolerance,
				bleed: style.bleed,
				contiguous: style.contiguous,
				isExterior,
				borderPixels,
				hidden: false,
			},
		})
		if (!insertIndex) {
			editor.sendToBack([fillShapeId])
		}
	})

	logDiagnostic(
		'paint-bucket',
		'event',
		`Paint Bucket filled ${filledPixels} px (${style.color}, ${isExterior ? 'exterior/bg' : 'interior'})`,
		{
			targetCount: targetShapes.length,
			targetShapeId: linkTargetId,
			isExterior,
			borderPixels,
			tolerance: style.tolerance,
			bleed: style.bleed,
			contiguous: style.contiguous,
			canvas: `${canvasW}x${canvasH}`,
		}
	)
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
