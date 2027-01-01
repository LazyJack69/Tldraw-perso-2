import {
	type CSSProperties,
	type ReactNode,
	memo,
	useEffect,
	useRef,
	useState,
} from 'react'
import {
	DefaultStylePanel,
	type Editor,
	type TLImageShape,
	type TLUiStylePanelProps,
	useEditor,
	useValue,
} from 'tldraw'
import { IconLibrary } from './iconLibrary'
import {
	type PaintBucketFillLayer,
	eraseBackgroundColorFromFills,
	getPaintBucketFillLayers,
	paintBucketStyle,
	removeExteriorPaintBucketFills,
	removePaintBucketFillById,
	removePaintBucketFills,
	togglePaintBucketFillVisibility,
} from './paintBucket'
import {
	type ExtractedSvgParts,
	type SvgColorPart,
	type SvgPaintInfo,
	type SvgRecolorOptions,
	applyRecolorToSvgImageShapes,
	extractSvgColorParts,
	getOriginalSvgForAsset,
	getOriginalSvgForAssetSync,
	getSvgImageAssetForShape,
	inspectSvgPaints,
	isSvgImageShape,
	renderSvgHighlightPreview,
} from './svgRecolor'
import {
	type PenStyle,
	type StabiloStyle,
	VECTOR_PATH_TYPE,
	type VectorPathShape,
	penStyle,
	pickStyle,
	stabiloStyle,
} from './vectorPath'

const HEX = /^#[0-9A-Fa-f]{6}$/
const MIN_STROKE_WIDTH = 0.25
const MAX_STROKE_WIDTH = 64
const MAX_BLUR = 30

// Palette de raccourcis de couleurs courantes
const QUICK_COLORS = [
	'#1D1D1D',
	'#FFFFFF',
	'#FFE066', // Jaune Stabilo
	'#69DB7C', // Vert surligneur
	'#4DABF7', // Bleu surligneur
	'#FF8787', // Rose surligneur
	'#FFA94D', // Orange surligneur
	'#DA77F2', // Violet surligneur
	'#2F80ED',
	'#E03131',
]

const CUSTOM_TOOL_IDS = [
	'pen',
	'classic-brush',
	'quill',
	'vector-arrow',
	'stamp',
	'stabilo',
	'highlighter',
	'paint-bucket',
]

const TOOL_NAMES: Record<string, string> = {
	pen: 'Stylo',
	stabilo: 'Surligneur (Stabilo)',
	highlighter: 'Surligneur',
	'classic-brush': 'Pinceau',
	quill: 'Plume',
	'vector-arrow': 'Flèche',
	stamp: 'Tampon',
	'paint-bucket': 'Seau de peinture',
}

function isCustomToolOrShape(editor: Editor): boolean {
	const currentToolId = editor.getCurrentToolId()
	if (CUSTOM_TOOL_IDS.includes(currentToolId)) return true

	// Vérifie si la sélection actuelle contient un tracé vectoriel personnalisé ou un SVG importé
	const selectedIds = editor.getSelectedShapeIds()
	if (selectedIds.length > 0) {
		const descendants = editor.getShapeAndDescendantIds(selectedIds)
		for (const id of descendants) {
			const shape = editor.getShape(id)
			if (!shape) continue
			if (editor.isShapeOfType(shape, VECTOR_PATH_TYPE)) return true
			if (isSvgImageShape(editor, shape)) return true
		}
	}

	return false
}

const rowStyle: CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'space-between',
	gap: 8,
}

// Sélecteur couleur complet : pastilles rapides + sélecteur natif + code hexadécimal
function ColorSelector(props: {
	label: string
	value: string
	onChange(hex: string): void
}) {
	const { label, value, onChange } = props
	const [text, setText] = useState(value)
	useEffect(() => setText(value), [value])

	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
			<div style={rowStyle}>
				<span style={{ fontSize: 11, fontWeight: 500, color: 'var(--tl-color-text, #333)' }}>
					{label}
				</span>
				<div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
					<input
						type="color"
						value={value.toLowerCase()}
						onChange={(e) => onChange(e.target.value.toUpperCase())}
						style={{
							width: 26,
							height: 24,
							padding: 0,
							border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
							borderRadius: 4,
							background: 'none',
							cursor: 'pointer',
						}}
					/>
					<input
						type="text"
						value={text}
						maxLength={7}
						spellCheck={false}
						onChange={(e) => {
							let v = e.target.value.trim().toUpperCase()
							if (!v.startsWith('#')) v = '#' + v
							setText(v)
							if (HEX.test(v)) onChange(v)
						}}
						style={{
							width: 64,
							height: 24,
							fontFamily: 'monospace',
							fontSize: 11,
							padding: '2px 4px',
							borderRadius: 4,
							border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
							background: 'var(--tl-color-input, transparent)',
							color: 'inherit',
							textAlign: 'center',
						}}
					/>
				</div>
			</div>

			{/* Nuancier rapide */}
			<div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
				{QUICK_COLORS.map((c) => {
					const isSelected = value.toUpperCase() === c
					return (
						<button
							key={c}
							type="button"
							title={c}
							onClick={() => onChange(c)}
							style={{
								width: 18,
								height: 18,
								borderRadius: '50%',
								background: c,
								border: isSelected ? '2px solid #2f80ed' : '1px solid rgba(128, 128, 128, 0.4)',
								boxShadow: isSelected ? '0 0 0 1px #fff inset' : 'none',
								cursor: 'pointer',
								padding: 0,
							}}
						/>
					)
				})}
			</div>
		</div>
	)
}

function SliderRow(props: {
	label: string
	value: number
	min: number
	max: number
	step: number
	display: string
	onChange(value: number): void
}) {
	const { label, value, min, max, step, display, onChange } = props
	return (
		<div style={rowStyle}>
			<span style={{ fontSize: 11, fontWeight: 500, minWidth: 54 }}>{label}</span>
			<input
				type="range"
				min={min}
				max={max}
				step={step}
				value={value}
				onChange={(e) => onChange(Number(e.target.value))}
				style={{ flex: 1, minWidth: 0, cursor: 'pointer', accentColor: '#2f80ed' }}
			/>
			<span style={{ fontSize: 11, fontFamily: 'monospace', minWidth: 38, textAlign: 'right', opacity: 0.8 }}>
				{display}
			</span>
		</div>
	)
}

function CollapsibleSection(props: {
	title: string
	enabled: boolean
	onToggle(enabled: boolean): void
	children: ReactNode
}) {
	const { title, enabled, onToggle, children } = props
	return (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				gap: 8,
				padding: '8px 10px',
				borderRadius: 'var(--tl-radius-2, 6px)',
				background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
			}}
		>
			<label
				style={{
					display: 'flex',
					alignItems: 'center',
					gap: 8,
					cursor: 'pointer',
					userSelect: 'none',
				}}
			>
				<input
					type="checkbox"
					checked={enabled}
					onChange={(e) => onToggle(e.target.checked)}
					style={{ cursor: 'pointer', accentColor: '#2f80ed' }}
				/>
				<span style={{ fontSize: 12, fontWeight: 600 }}>{title}</span>
			</label>

			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					gap: 8,
					opacity: enabled ? 1 : 0.4,
					pointerEvents: enabled ? 'auto' : 'none',
					transition: 'opacity 0.15s ease',
				}}
			>
				{children}
			</div>
		</div>
	)
}

type PartMode = 'color' | 'element'

interface VectorColorPartItem extends SvgColorPart {
	shapeIds: string[]
}

function buildVectorParts(vectors: VectorPathShape[]): {
	byColor: VectorColorPartItem[]
	byElement: VectorColorPartItem[]
} {
	const colorMap = new Map<string, VectorColorPartItem>()
	const byElement: VectorColorPartItem[] = []

	vectors.forEach((shape, idx) => {
		const num = idx + 1
		const fillHex = shape.props.fill.toUpperCase()
		if (shape.props.fillEnabled) {
			const key = `fill:${fillHex}`
			const existing = colorMap.get(key)
			if (existing) {
				existing.count++
				existing.shapeIds.push(shape.id)
				existing.elementIndices.push(idx)
			} else {
				colorMap.set(key, {
					id: key,
					kind: 'fill',
					originalColor: fillHex,
					currentColor: fillHex,
					label: 'Remplissage',
					count: 1,
					elementIndices: [idx],
					modified: false,
					enabled: true,
					shapeIds: [shape.id],
				})
			}
		}
		byElement.push({
			id: `vec:${shape.id}:fill`,
			kind: 'fill',
			originalColor: shape.props.fillEnabled ? fillHex : 'none',
			currentColor: fillHex,
			label: `Tracé ${num} · Remplissage`,
			count: 1,
			elementIndices: [idx],
			modified: false,
			enabled: shape.props.fillEnabled,
			originallyNone: !shape.props.fillEnabled,
			toggleable: true,
			tagName: 'path',
			opacity: Math.round(shape.opacity * 100) / 100,
			strokeWidth: shape.props.strokeWidth,
			shapeIds: [shape.id],
		})

		const strokeHex = shape.props.stroke.toUpperCase()
		if (shape.props.strokeEnabled) {
			const key = `stroke:${strokeHex}`
			const existing = colorMap.get(key)
			if (existing) {
				existing.count++
				existing.shapeIds.push(shape.id)
				existing.elementIndices.push(idx)
			} else {
				colorMap.set(key, {
					id: key,
					kind: 'stroke',
					originalColor: strokeHex,
					currentColor: strokeHex,
					label: 'Contour',
					count: 1,
					elementIndices: [idx],
					modified: false,
					enabled: true,
					shapeIds: [shape.id],
				})
			}
		}
		byElement.push({
			id: `vec:${shape.id}:stroke`,
			kind: 'stroke',
			originalColor: shape.props.strokeEnabled ? strokeHex : 'none',
			currentColor: strokeHex,
			label: `Tracé ${num} · Contour`,
			count: 1,
			elementIndices: [idx],
			modified: false,
			enabled: shape.props.strokeEnabled,
			originallyNone: !shape.props.strokeEnabled,
			toggleable: true,
			tagName: 'path',
			opacity: Math.round(shape.opacity * 100) / 100,
			strokeWidth: shape.props.strokeWidth,
			shapeIds: [shape.id],
		})
	})

	const byColor = Array.from(colorMap.values())
	const kindCounts = new Map<string, number>()
	for (const p of byColor) kindCounts.set(p.kind, (kindCounts.get(p.kind) ?? 0) + 1)
	const kindSeen = new Map<string, number>()
	for (const p of byColor) {
		if ((kindCounts.get(p.kind) ?? 0) > 1) {
			const n = (kindSeen.get(p.kind) ?? 0) + 1
			kindSeen.set(p.kind, n)
			p.label = `${p.label} ${n}`
		}
	}

	return { byColor, byElement }
}

// Section de recolorisation par partie/couleur réutilisant ColorSelector (palette rapide + sélecteur + hex)
function SvgPartsColorSection(props: {
	mode: PartMode
	onModeChange(mode: PartMode): void
	parts: Array<SvgColorPart | VectorColorPartItem>
	activePartId: string | null
	onSelectPart(part: SvgColorPart | VectorColorPartItem | null): void
	onChangePartColor(part: SvgColorPart | VectorColorPartItem, hex: string): void
	onChangeElementProps?(
		part: SvgColorPart | VectorColorPartItem,
		props: { opacity?: number; strokeWidth?: number }
	): void
	onTogglePartEnabled?(part: SvgColorPart | VectorColorPartItem, enabled: boolean): void
	onResetPart?(part: SvgColorPart | VectorColorPartItem): void
	onHoverPart?(part: SvgColorPart | VectorColorPartItem | null): void
}) {
	const {
		mode,
		onModeChange,
		parts,
		activePartId,
		onSelectPart,
		onChangePartColor,
		onChangeElementProps,
		onTogglePartEnabled,
		onResetPart,
		onHoverPart,
	} = props

	return (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				gap: 8,
				padding: '8px 10px',
				borderRadius: 'var(--tl-radius-2, 6px)',
				background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
			}}
		>
			<div style={rowStyle}>
				<span style={{ fontSize: 12, fontWeight: 600 }}>Parties ({parts.length})</span>
				<div
					style={{
						display: 'inline-flex',
						borderRadius: 4,
						overflow: 'hidden',
						border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
					}}
				>
					<button
						type="button"
						onClick={() => onModeChange('color')}
						style={{
							padding: '2px 7px',
							fontSize: 10,
							border: 'none',
							background:
								mode === 'color' ? 'var(--tl-color-selected, #2f80ed)' : 'transparent',
							color: mode === 'color' ? '#ffffff' : 'inherit',
							fontWeight: mode === 'color' ? 600 : 400,
							cursor: 'pointer',
						}}
					>
						Couleurs
					</button>
					<button
						type="button"
						onClick={() => onModeChange('element')}
						style={{
							padding: '2px 7px',
							fontSize: 10,
							border: 'none',
							borderLeft: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
							background:
								mode === 'element' ? 'var(--tl-color-selected, #2f80ed)' : 'transparent',
							color: mode === 'element' ? '#ffffff' : 'inherit',
							fontWeight: mode === 'element' ? 600 : 400,
							cursor: 'pointer',
						}}
					>
						Éléments
					</button>
				</div>
			</div>

			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					gap: 4,
					maxHeight: 230,
					overflowY: 'auto',
					overflowX: 'hidden',
					scrollbarGutter: 'stable',
					boxSizing: 'border-box',
					paddingRight: 2,
				}}
				onMouseLeave={() => onHoverPart?.(null)}
			>
				{parts.map((part) => {
					const isActive = activePartId === part.id
					const isEnabled = part.enabled !== false
					const safeColor = HEX.test(part.currentColor) ? part.currentColor : '#FF5733'
					return (
						<div
							key={part.id}
							style={{
								display: 'flex',
								flexDirection: 'column',
								gap: 6,
								borderRadius: 5,
								border: isActive
									? '1px solid var(--tl-color-selected, #2f80ed)'
									: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.22))',
								background: isActive
									? 'var(--tl-color-panel, #ffffff)'
									: 'transparent',
								padding: '4px 6px',
							}}
							onMouseEnter={() => onHoverPart?.(part)}
						>
							<div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
								{part.toggleable && onTogglePartEnabled && (
									<input
										type="checkbox"
										checked={isEnabled}
										title={
											isEnabled
												? `Désactiver ${part.label}`
												: `Activer ${part.label} en couleur unie`
										}
										onChange={(e) => {
											e.stopPropagation()
											onTogglePartEnabled(part, e.target.checked)
										}}
										style={{
											margin: 0,
											width: 13,
											height: 13,
											cursor: 'pointer',
											accentColor: '#2f80ed',
											flexShrink: 0,
										}}
									/>
								)}
								<button
									type="button"
									onClick={() => onSelectPart(isActive ? null : part)}
									title={`${part.label} (${isEnabled ? safeColor : 'aucun'}) — Cliquer pour modifier`}
									style={{
										display: 'flex',
										alignItems: 'center',
										gap: 7,
										flex: 1,
										minWidth: 0,
										padding: 0,
										border: 'none',
										background: 'transparent',
										color: 'inherit',
										cursor: 'pointer',
										textAlign: 'left',
										opacity: isEnabled ? 1 : 0.72,
									}}
								>
									<span
										style={{
											width: 16,
											height: 16,
											borderRadius: 4,
											background: isEnabled
												? safeColor
												: 'linear-gradient(135deg, transparent 44%, #e03131 44%, #e03131 56%, transparent 56%), repeating-conic-gradient(rgba(128,128,128,0.18) 0% 25%, transparent 0% 50%) 0 0 / 8px 8px',
											border: '1px solid rgba(128, 128, 128, 0.45)',
											flexShrink: 0,
											boxShadow: isEnabled ? 'inset 0 0 0 1px rgba(255,255,255,0.2)' : 'none',
										}}
									/>
									<span
										style={{
											fontSize: 11,
											fontWeight: isActive ? 600 : 500,
											flex: 1,
											minWidth: 0,
											overflow: 'hidden',
											textOverflow: 'ellipsis',
											whiteSpace: 'nowrap',
										}}
									>
										{part.label}
									</span>
									{mode === 'color' && part.count > 1 && (
										<span
											style={{
												fontSize: 10,
												opacity: 0.65,
												fontFamily: 'monospace',
												flexShrink: 0,
											}}
										>
											×{part.count}
										</span>
									)}
									<span
										style={{
											fontSize: 10,
											fontFamily: 'monospace',
											opacity: 0.72,
											flexShrink: 0,
										}}
									>
										{isEnabled ? safeColor : 'aucun'}
									</span>
								</button>
								{part.modified && onResetPart && (
									<button
										type="button"
										title="Restaurer la couleur d'origine de cette partie"
										onClick={(e) => {
											e.stopPropagation()
											onResetPart(part)
										}}
										style={{
											width: 18,
											height: 18,
											padding: 0,
											border: 'none',
											borderRadius: 3,
											background: 'transparent',
											color: 'inherit',
											opacity: 0.65,
											cursor: 'pointer',
											fontSize: 12,
											lineHeight: '18px',
											flexShrink: 0,
										}}
									>
										↺
									</button>
								)}
							</div>

							{mode === 'element' && (part.groupPath || part.viaUse || part.viaImage || part.isClosed !== undefined) && (
								<div
									style={{
										display: 'flex',
										alignItems: 'center',
										gap: 6,
										paddingLeft: part.toggleable ? 19 : 2,
										fontSize: 9.5,
										opacity: 0.65,
										overflow: 'hidden',
										whiteSpace: 'nowrap',
										textOverflow: 'ellipsis',
									}}
								>
									{part.viaImage && (
										<span
											style={{
												fontFamily: 'monospace',
												padding: '0 3px',
												borderRadius: 3,
												border: '1px solid rgba(128,128,128,0.35)',
												flexShrink: 0,
											}}
										>
											&lt;svg&gt;
										</span>
									)}
									{part.viaUse && (
										<span
											style={{
												fontFamily: 'monospace',
												padding: '0 3px',
												borderRadius: 3,
												border: '1px solid rgba(128,128,128,0.35)',
												flexShrink: 0,
											}}
										>
											&lt;use&gt;
										</span>
									)}
									{part.groupPath && (
										<span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
											{part.groupPath}
										</span>
									)}
									{part.tagName === 'path' && part.isClosed === false && (
										<span style={{ flexShrink: 0 }}>ouvert</span>
									)}
								</div>
							)}

							{isActive && (
								<div
									style={{
										display: 'flex',
										flexDirection: 'column',
										gap: 6,
										paddingTop: 6,
										borderTop: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.18))',
									}}
								>
									<ColorSelector
										label={isEnabled ? 'Couleur' : 'Activer avec la couleur'}
										value={safeColor}
										onChange={(hex) => onChangePartColor(part, hex)}
									/>
									{mode === 'element' && onChangeElementProps && part.kind !== 'stop' && (
										<>
											<SliderRow
												label="Opacité"
												value={part.opacity ?? 1}
												min={0}
												max={1}
												step={0.01}
												display={`${Math.round((part.opacity ?? 1) * 100)} %`}
												onChange={(opacity) => onChangeElementProps(part, { opacity })}
											/>
											{part.kind === 'stroke' && (
												<SliderRow
													label="Épaisseur"
													value={part.strokeWidth ?? 1}
													min={MIN_STROKE_WIDTH}
													max={Math.max(MAX_STROKE_WIDTH, part.strokeWidth ?? 1)}
													step={0.25}
													display={`${part.strokeWidth ?? 1} px`}
													onChange={(strokeWidth) =>
														onChangeElementProps(part, { strokeWidth })
													}
												/>
											)}
										</>
									)}
								</div>
							)}
						</div>
					)
				})}
			</div>
		</div>
	)
}

// Panneau de configuration personnalisé des tracés vectoriels et des SVG importés
export function VectorPropertiesPanel({ isMobile }: { isMobile?: boolean }) {
	const editor = useEditor()
	const panelRef = useRef<HTMLDivElement>(null)
	const pen = useValue('penStyle', () => penStyle.get(), [])
	const stabilo = useValue('stabiloStyle', () => stabiloStyle.get(), [])
	const toolId = useValue('currentToolId', () => editor.getCurrentToolId(), [editor])

	const selectedVectors = useValue(
		'selectedVectors',
		() => {
			const ids = editor.getShapeAndDescendantIds(editor.getSelectedShapeIds())
			const result: VectorPathShape[] = []
			for (const id of ids) {
				const shape = editor.getShape(id)
				if (shape && editor.isShapeOfType(shape, VECTOR_PATH_TYPE)) result.push(shape)
			}
			return result
		},
		[editor]
	)

	const selectedSvgImages = useValue(
		'selectedSvgImages',
		() => {
			const ids = editor.getShapeAndDescendantIds(editor.getSelectedShapeIds())
			const result: TLImageShape[] = []
			for (const id of ids) {
				const shape = editor.getShape(id)
				if (shape && isSvgImageShape(editor, shape)) result.push(shape)
			}
			return result
		},
		[editor]
	)

	const hasVectors = selectedVectors.length > 0
	const hasSvgImages = selectedSvgImages.length > 0
	const isSvgOnlySelection = hasSvgImages && !hasVectors

	// Inspect the first selected SVG image asset (for initial paint detection & saved style meta)
	const primarySvgAsset = useValue(
		'primarySvgAsset',
		() => {
			if (selectedSvgImages.length === 0) return null
			return getSvgImageAssetForShape(editor, selectedSvgImages[0])
		},
		[editor, selectedSvgImages]
	)

	const [asyncSvgData, setAsyncSvgData] = useState<{
		assetId: string
		svg: string
		info: SvgPaintInfo
	} | null>(null)
	const [partMode, setPartMode] = useState<PartMode>('color')
	const [activePartId, setActivePartId] = useState<string | null>(null)

	// Conserve les shapeIds ciblés lors d'un glissement continu du sélecteur de couleur sur un groupe vectoriel
	const lockedVectorTargetRef = useRef<{
		partId: string
		kind: 'fill' | 'stroke'
		shapeIds: string[]
	} | null>(null)

	// Restauration garantie de l'aperçu de survol (aucune mutation du store / historique)
	const restoreHoverPreviewRef = useRef<(() => void) | null>(null)
	const clearHoverPreview = () => {
		if (restoreHoverPreviewRef.current) {
			restoreHoverPreviewRef.current()
			restoreHoverPreviewRef.current = null
		}
	}

	const selectionKey =
		selectedVectors.map((s) => s.id).join(',') + '|' + selectedSvgImages.map((s) => s.id).join(',')

	useEffect(() => {
		clearHoverPreview()
		setActivePartId(null)
		lockedVectorTargetRef.current = null
	}, [selectionKey])

	useEffect(() => {
		return () => clearHoverPreview()
	}, [])

	useEffect(() => {
		if (!primarySvgAsset) return
		const syncSvg = getOriginalSvgForAssetSync(primarySvgAsset)
		if (syncSvg) return
		let cancelled = false
		void getOriginalSvgForAsset(primarySvgAsset).then((svgText) => {
			if (cancelled || !svgText) return
			setAsyncSvgData({
				assetId: primarySvgAsset.id,
				svg: svgText,
				info: inspectSvgPaints(svgText),
			})
		})
		return () => {
			cancelled = true
		}
	}, [primarySvgAsset])

	const primaryOriginalSvg = primarySvgAsset
		? getOriginalSvgForAssetSync(primarySvgAsset) ??
			(asyncSvgData?.assetId === primarySvgAsset.id ? asyncSvgData.svg : null)
		: null

	const svgPaintInfo: SvgPaintInfo | null = primarySvgAsset
		? primaryOriginalSvg
			? inspectSvgPaints(primaryOriginalSvg)
			: asyncSvgData?.assetId === primarySvgAsset.id
				? asyncSvgData.info
				: {
						hasFill: true,
						hasStroke: true,
						detectedFill: '#1D1D1D',
						detectedStroke: '#1D1D1D',
						detectedStrokeWidth: 2,
					}
		: null

	const primarySvgMetaStyle: SvgRecolorOptions =
		((primarySvgAsset?.meta as Record<string, unknown> | undefined)?.svgStyle as
			| SvgRecolorOptions
			| undefined) ?? {}

	const hasSvgOverrides = Object.keys(primarySvgMetaStyle).length > 0

	const extractedSvgParts: ExtractedSvgParts | null =
		isSvgOnlySelection && primaryOriginalSvg
			? extractSvgColorParts(primaryOriginalSvg, primarySvgMetaStyle)
			: null

	const vectorParts = hasVectors ? buildVectorParts(selectedVectors) : null
	const activePartsList: Array<SvgColorPart | VectorColorPartItem> = isSvgOnlySelection
		? partMode === 'color'
			? (extractedSvgParts?.byColor ?? [])
			: (extractedSvgParts?.byElement ?? [])
		: vectorParts
			? partMode === 'color'
				? vectorParts.byColor
				: vectorParts.byElement
			: []

	const showPartsSection =
		(isSvgOnlySelection &&
			((extractedSvgParts?.byColor.length ?? 0) > 0 || (extractedSvgParts?.byElement.length ?? 0) > 0)) ||
		(hasVectors && !hasSvgImages && (selectedVectors.length > 1 || (vectorParts?.byColor.length ?? 0) > 1))

	const isStabiloTool = toolId === 'stabilo' || toolId === 'highlighter'
	const activeLinecap = isStabiloTool ? 'square' : 'round'

	// Agrège intelligemment les propriétés des tracés vectoriels sélectionnés
	// pour éviter qu'un premier tracé sans contour (ou sans remplissage) ne grise toute la section.
	const vectorStrokeSample =
		selectedVectors.find((s) => s.props.strokeEnabled) ?? selectedVectors[0]
	const vectorFillSample =
		selectedVectors.find((s) => s.props.fillEnabled) ?? selectedVectors[0]
	const anyVectorStrokeEnabled = selectedVectors.some((s) => s.props.strokeEnabled)
	const anyVectorFillEnabled = selectedVectors.some((s) => s.props.fillEnabled)

	const avgShapeOpacity = useValue(
		'avgShapeOpacity',
		() => {
			if (hasSvgImages) {
				const total = selectedSvgImages.reduce((acc, s) => acc + s.opacity, 0)
				return total / selectedSvgImages.length
			}
			if (hasVectors) {
				const total = selectedVectors.reduce((acc, s) => acc + s.opacity, 0)
				return total / selectedVectors.length
			}
			return 1
		},
		[editor, selectedSvgImages, selectedVectors, hasSvgImages, hasVectors]
	)

	const style: PenStyle = hasVectors
		? {
				...pickStyle(selectedVectors[0].props),
				stroke: vectorStrokeSample.props.stroke,
				strokeEnabled: anyVectorStrokeEnabled,
				strokeOpacity: vectorStrokeSample.props.strokeOpacity,
				strokeWidth: vectorStrokeSample.props.strokeWidth,
				strokeLinecap: vectorStrokeSample.props.strokeLinecap,
				strokeLinejoin: vectorStrokeSample.props.strokeLinejoin,
				fill: vectorFillSample.props.fill,
				fillEnabled: anyVectorFillEnabled,
				fillOpacity: vectorFillSample.props.fillOpacity,
			}
		: isSvgOnlySelection && svgPaintInfo
			? (() => {
					const elOverrides = primarySvgMetaStyle.elementOverrides ?? {}
					const hasAnyVisibleFillOverride = Object.entries(elOverrides).some(
						([k, v]) => k.endsWith(':fill') && v.toLowerCase() !== 'none'
					)
					const hasAnyVisibleStrokeOverride = Object.entries(elOverrides).some(
						([k, v]) => k.endsWith(':stroke') && v.toLowerCase() !== 'none'
					)
					const firstVisibleFillOverride = Object.entries(elOverrides).find(
						([k, v]) => k.endsWith(':fill') && v.toLowerCase() !== 'none'
					)?.[1]
					return {
						stroke: primarySvgMetaStyle.stroke ?? svgPaintInfo.detectedStroke ?? '#1D1D1D',
						strokeEnabled:
							primarySvgMetaStyle.strokeEnabled ?? (svgPaintInfo.hasStroke || hasAnyVisibleStrokeOverride),
						strokeOpacity: primarySvgMetaStyle.strokeOpacity ?? 1,
						strokeWidth: primarySvgMetaStyle.strokeWidth ?? svgPaintInfo.detectedStrokeWidth ?? 2,
						strokeLinecap: primarySvgMetaStyle.strokeLinecap ?? 'round',
						strokeLinejoin: primarySvgMetaStyle.strokeLinejoin ?? 'round',
						fill:
							primarySvgMetaStyle.fill ??
							firstVisibleFillOverride ??
							svgPaintInfo.detectedFill ??
							'#FF5733',
						fillEnabled:
							primarySvgMetaStyle.fillEnabled ?? (svgPaintInfo.hasFill || hasAnyVisibleFillOverride),
						fillOpacity: primarySvgMetaStyle.fillOpacity ?? 1,
						blur: 0,
					}
				})()
			: isStabiloTool
				? ({ ...stabilo, strokeLinecap: stabilo.strokeLinecap || 'square' } as unknown as PenStyle)
				: pen

	const update = (patch: Partial<PenStyle>) => {
		const isStrokeDetailOnly =
			patch.strokeEnabled === undefined &&
			(patch.stroke !== undefined ||
				patch.strokeOpacity !== undefined ||
				patch.strokeWidth !== undefined ||
				patch.strokeLinecap !== undefined ||
				patch.strokeLinejoin !== undefined)

		const isFillDetailOnly =
			patch.fillEnabled === undefined &&
			(patch.fill !== undefined || patch.fillOpacity !== undefined)

		// Si aucun tracé/SVG n'est sélectionné, met à jour le style par défaut de l'outil
		if (!hasVectors && !hasSvgImages) {
			if (isStabiloTool) {
				stabiloStyle.set({ ...stabiloStyle.get(), ...(patch as Partial<StabiloStyle>) })
			} else {
				penStyle.set({ ...penStyle.get(), ...patch })
			}
			return
		}

		if (hasVectors) {
			// Sur un groupe multi-tracés (ex. SVG importé), modifier la couleur de contour ne touche
			// que les tracés avec contour actif, et modifier le remplissage ne touche que les tracés remplis.
			let targets = selectedVectors
			if (isStrokeDetailOnly && anyVectorStrokeEnabled) {
				targets = selectedVectors.filter((s) => s.props.strokeEnabled)
			} else if (isFillDetailOnly && anyVectorFillEnabled) {
				targets = selectedVectors.filter((s) => s.props.fillEnabled)
			}
			editor.updateShapes(
				targets.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, props: patch }))
			)
		}

		if (hasSvgImages) {
			const svgPatch: Partial<SvgRecolorOptions> = {}
			if (patch.stroke !== undefined) svgPatch.stroke = patch.stroke
			if (patch.strokeEnabled !== undefined) svgPatch.strokeEnabled = patch.strokeEnabled
			if (patch.strokeOpacity !== undefined) svgPatch.strokeOpacity = patch.strokeOpacity
			if (patch.strokeWidth !== undefined) svgPatch.strokeWidth = patch.strokeWidth
			if (patch.strokeLinecap !== undefined) svgPatch.strokeLinecap = patch.strokeLinecap
			if (patch.strokeLinejoin !== undefined) svgPatch.strokeLinejoin = patch.strokeLinejoin
			if (patch.fill !== undefined) svgPatch.fill = patch.fill
			if (patch.fillEnabled !== undefined) {
				svgPatch.fillEnabled = patch.fillEnabled
				if (patch.fillEnabled === true) {
					svgPatch.fill = patch.fill ?? style.fill
					svgPatch.fillNoneShapes = true
				} else {
					svgPatch.fillNoneShapes = false
				}
			}
			if (patch.fillOpacity !== undefined) svgPatch.fillOpacity = patch.fillOpacity

			const clearChannelOverrides =
				patch.fillEnabled !== undefined
					? 'fill'
					: patch.strokeEnabled !== undefined
						? 'stroke'
						: patch.fill !== undefined && patch.stroke === undefined
							? 'fill'
							: patch.stroke !== undefined && patch.fill === undefined
								? 'stroke'
								: undefined

			clearHoverPreview()
			void applyRecolorToSvgImageShapes(editor, selectedSvgImages, svgPatch, {
				clearChannelOverrides,
			})
		}
	}

	const handleSelectPart = (part: SvgColorPart | VectorColorPartItem | null) => {
		if (!part) {
			setActivePartId(null)
			lockedVectorTargetRef.current = null
			return
		}
		setActivePartId(part.id)
		if ('shapeIds' in part && (part.kind === 'fill' || part.kind === 'stroke')) {
			lockedVectorTargetRef.current = {
				partId: part.id,
				kind: part.kind,
				shapeIds: [...part.shapeIds],
			}
		} else {
			lockedVectorTargetRef.current = null
		}
	}

	const handleChangePartColor = (part: SvgColorPart | VectorColorPartItem, hex: string) => {
		const normalized = hex.toUpperCase()
		clearHoverPreview()

		if ('shapeIds' in part) {
			const isColorBucket = part.id.startsWith('fill:') || part.id.startsWith('stroke:')
			const locked = lockedVectorTargetRef.current
			const targetIds =
				locked && locked.partId === part.id ? locked.shapeIds : part.shapeIds
			const propPatch: Partial<PenStyle> =
				part.kind === 'stroke'
					? { stroke: normalized, strokeEnabled: true }
					: { fill: normalized, fillEnabled: true }
			const targets = targetIds
				.map((id) => selectedVectors.find((s) => s.id === id))
				.filter((s): s is VectorPathShape => !!s)
			if (isColorBucket && (part.kind === 'fill' || part.kind === 'stroke')) {
				const nextId = `${part.kind}:${normalized}`
				lockedVectorTargetRef.current = {
					partId: nextId,
					kind: part.kind,
					shapeIds: [...targetIds],
				}
				if (activePartId === part.id) {
					setActivePartId(nextId)
				}
			}
			if (targets.length > 0) {
				editor.updateShapes(
					targets.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, props: propPatch }))
				)
			}
			return
		}

		if (!hasSvgImages) return
		if (part.id.startsWith('el:')) {
			const elKey = part.id.slice(3) // e.g. "2:fill"
			void applyRecolorToSvgImageShapes(editor, selectedSvgImages, {
				elementOverrides: { [elKey]: normalized },
			})
		} else {
			const removeElementKeys = part.elementIndices.map((idx) => `${idx}:${part.kind}`)
			void applyRecolorToSvgImageShapes(
				editor,
				selectedSvgImages,
				{
					colorOverrides: { [part.id]: normalized },
				},
				{ removeElementKeys }
			)
		}
	}

	const handleTogglePartEnabled = (part: SvgColorPart | VectorColorPartItem, enabled: boolean) => {
		clearHoverPreview()

		if ('shapeIds' in part) {
			const propPatch: Partial<PenStyle> =
				part.kind === 'stroke'
					? { strokeEnabled: enabled }
					: { fillEnabled: enabled }
			const targets = part.shapeIds
				.map((id) => selectedVectors.find((s) => s.id === id))
				.filter((s): s is VectorPathShape => !!s)
			if (targets.length > 0) {
				editor.updateShapes(
					targets.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, props: propPatch }))
				)
			}
			return
		}

		if (!hasSvgImages || !part.id.startsWith('el:')) return
		const elKey = part.id.slice(3)
		const fallbackHex = HEX.test(part.currentColor)
			? part.currentColor.toUpperCase()
			: part.kind === 'stroke'
				? style.stroke.toUpperCase()
				: style.fill.toUpperCase()
		void applyRecolorToSvgImageShapes(editor, selectedSvgImages, {
			elementOverrides: { [elKey]: enabled ? fallbackHex : 'none' },
		})
	}

	const handleChangeElementProps = (
		part: SvgColorPart | VectorColorPartItem,
		nextProps: { opacity?: number; strokeWidth?: number }
	) => {
		clearHoverPreview()

		if ('shapeIds' in part) {
			const targets = part.shapeIds
				.map((id) => selectedVectors.find((s) => s.id === id))
				.filter((s): s is VectorPathShape => !!s)
			if (targets.length === 0) return
			if (nextProps.opacity !== undefined) {
				const clamped = Math.min(1, Math.max(0, nextProps.opacity))
				editor.updateShapes(
					targets.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, opacity: clamped }))
				)
			}
			if (nextProps.strokeWidth !== undefined) {
				const propPatch: Partial<PenStyle> = { strokeWidth: nextProps.strokeWidth }
				editor.updateShapes(
					targets.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, props: propPatch }))
				)
			}
			return
		}

		if (!hasSvgImages || !part.id.startsWith('el:')) return
		const elIdx = part.id.slice(3).split(':')[0]
		if (!elIdx) return
		void applyRecolorToSvgImageShapes(editor, selectedSvgImages, {
			elementProps: { [elIdx]: nextProps },
		})
	}

	const handleResetPart = (part: SvgColorPart | VectorColorPartItem) => {
		if ('shapeIds' in part || !hasSvgImages) return
		clearHoverPreview()
		if (part.id.startsWith('el:')) {
			const elKey = part.id.slice(3)
			const elIdx = elKey.split(':')[0]
			void applyRecolorToSvgImageShapes(
				editor,
				selectedSvgImages,
				{},
				{ removeElementKey: elKey, removeElementPropsKey: elIdx }
			)
		} else {
			void applyRecolorToSvgImageShapes(
				editor,
				selectedSvgImages,
				{},
				{ removeColorKey: part.id }
			)
		}
	}

	const handleHoverPart = (part: SvgColorPart | VectorColorPartItem | null) => {
		clearHoverPreview()
		if (!part) return

		if ('shapeIds' in part) {
			const targetSet = new Set(part.shapeIds)
			const prevOpacities: Array<{ el: HTMLElement; opacity: string }> = []
			for (const shape of selectedVectors) {
				if (targetSet.has(shape.id)) continue
				const domEl = document.querySelector(`[data-shape-id="${shape.id}"]`) as HTMLElement | null
				if (domEl) {
					prevOpacities.push({ el: domEl, opacity: domEl.style.opacity })
					domEl.style.opacity = '0.18'
				}
			}
			restoreHoverPreviewRef.current = () => {
				for (const item of prevOpacities) {
					item.el.style.opacity = item.opacity
				}
			}
			return
		}

		if (isSvgOnlySelection && primaryOriginalSvg && primarySvgAsset) {
			const previewUrl = renderSvgHighlightPreview(
				primaryOriginalSvg,
				primarySvgMetaStyle,
				part.elementIndices
			)
			if (!previewUrl) return
			const prevSrcs: Array<{ img: HTMLImageElement; src: string }> = []
			for (const shape of selectedSvgImages) {
				const img = document.querySelector(
					`[data-shape-id="${shape.id}"] img`
				) as HTMLImageElement | null
				if (img) {
					prevSrcs.push({ img, src: img.src })
					img.src = previewUrl
				}
			}
			restoreHoverPreviewRef.current = () => {
				for (const item of prevSrcs) {
					item.img.src = item.src
				}
			}
		}
	}

	const updateOverallOpacity = (opacity: number) => {
		const clamped = Math.min(1, Math.max(0, opacity))
		if (hasVectors) {
			editor.updateShapes(
				selectedVectors.map((s) => ({ id: s.id, type: VECTOR_PATH_TYPE, opacity: clamped }))
			)
		}
		if (hasSvgImages) {
			editor.updateShapes(
				selectedSvgImages.map((s) => ({ id: s.id, type: 'image' as const, opacity: clamped }))
			)
		}
	}

	const resetSvgColors = () => {
		if (!hasSvgImages) return
		clearHoverPreview()
		setActivePartId(null)
		void applyRecolorToSvgImageShapes(editor, selectedSvgImages, {}, { reset: true })
	}

	const percent = (n: number) => `${Math.round(n * 100)} %`

	// Empêche la molette dans le panneau de zoomer/déplacer le canvas
	useEffect(() => {
		const el = panelRef.current
		if (!el) return
		const handleWheel = (e: WheelEvent) => {
			e.stopPropagation()
		}
		el.addEventListener('wheel', handleWheel, { passive: true })
		return () => el.removeEventListener('wheel', handleWheel)
	}, [])

	const isStampTool = toolId === 'stamp'
	const isPaintBucketTool = toolId === 'paint-bucket'
	const bucketStyle = useValue('paintBucketStyle', () => paintBucketStyle.get(), [])
	const selectedSvgTargetId = selectedSvgImages.length === 1 ? selectedSvgImages[0].id : undefined
	const paintBucketLayers = useValue(
		'paintBucketLayers',
		() => getPaintBucketFillLayers(editor, isPaintBucketTool ? undefined : selectedSvgTargetId),
		[editor, isPaintBucketTool, selectedSvgTargetId]
	)

	const totalSelected = selectedVectors.length + selectedSvgImages.length
	const titleText = isPaintBucketTool
		? 'Seau de peinture'
		: hasVectors && hasSvgImages
			? `SVG & Tracés (${totalSelected})`
			: isSvgOnlySelection
				? selectedSvgImages.length > 1
					? `SVG importé (${selectedSvgImages.length})`
					: 'SVG importé'
				: hasVectors
					? `Tracé vectoriel (${selectedVectors.length})`
					: (TOOL_NAMES[toolId] ? `Outil ${TOOL_NAMES[toolId]}` : 'Propriétés vectorielles')
	const badgeText = isPaintBucketTool ? 'Raster' : isSvgOnlySelection ? 'SVG' : 'Vectoriel'

	return (
		<div
			ref={panelRef}
			data-testid="style.panel"
			className="tlui-style-panel tlui-style-panel__wrapper"
			data-ismobile={isMobile}
			style={{
				width: 244,
				maxWidth: 260,
				padding: 12,
				boxSizing: 'border-box',
				display: 'flex',
				flexDirection: 'column',
				gap: 10,
				maxHeight: 'calc(100vh - 120px)',
				overflowY: 'auto',
				overflowX: 'hidden',
				scrollbarGutter: 'stable',
				fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
				fontSize: 12,
				color: 'var(--tl-color-text, #1d1d1d)',
				background: 'var(--tl-color-panel, #ffffff)',
			}}
			onPointerDown={(e) => e.stopPropagation()}
		>
			{/* En-tête avec nom de l'outil ou sélection */}
			<div
				style={{
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'space-between',
					paddingBottom: 6,
					borderBottom: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.18))',
				}}
			>
				<span style={{ fontWeight: 600, fontSize: 13, letterSpacing: '-0.01em' }}>
					{titleText}
				</span>
				<span
					style={{
						fontSize: 10,
						padding: '2px 6px',
						borderRadius: 4,
						background: 'var(--tl-color-muted-1, rgba(128, 128, 128, 0.15))',
						color: 'var(--tl-color-muted-2, #666)',
						fontWeight: 500,
					}}
				>
					{badgeText}
				</span>
			</div>

			{/* Recolorisation individuelle par couleur ou par élément */}
			{showPartsSection && (
				<SvgPartsColorSection
					mode={partMode}
					onModeChange={(nextMode) => {
						clearHoverPreview()
						setPartMode(nextMode)
						setActivePartId(null)
						lockedVectorTargetRef.current = null
					}}
					parts={activePartsList}
					activePartId={activePartId}
					onSelectPart={handleSelectPart}
					onChangePartColor={handleChangePartColor}
					onChangeElementProps={handleChangeElementProps}
					onTogglePartEnabled={handleTogglePartEnabled}
					onResetPart={isSvgOnlySelection ? handleResetPart : undefined}
					onHoverPart={handleHoverPart}
				/>
			)}

			{/* Réglages dédiés à l'outil Seau de peinture */}
			{isPaintBucketTool && (
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 8,
						padding: '8px 10px',
						borderRadius: 'var(--tl-radius-2, 6px)',
						background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
					}}
				>
					<ColorSelector
						label="Couleur"
						value={bucketStyle.color}
						onChange={(color) => paintBucketStyle.set({ ...bucketStyle, color })}
					/>
					<SliderRow
						label="Opacité"
						value={bucketStyle.opacity}
						min={0.05}
						max={1}
						step={0.01}
						display={percent(bucketStyle.opacity)}
						onChange={(opacity) => paintBucketStyle.set({ ...bucketStyle, opacity })}
					/>
					<SliderRow
						label="Tolérance"
						value={bucketStyle.tolerance}
						min={0}
						max={120}
						step={1}
						display={`${bucketStyle.tolerance}`}
						onChange={(tolerance) => paintBucketStyle.set({ ...bucketStyle, tolerance })}
					/>
					<SliderRow
						label="Débord. AA"
						value={bucketStyle.bleed}
						min={0}
						max={4}
						step={1}
						display={`${bucketStyle.bleed} px`}
						onChange={(bleed) => paintBucketStyle.set({ ...bucketStyle, bleed })}
					/>
					<label
						style={{
							display: 'flex',
							alignItems: 'center',
							gap: 7,
							fontSize: 11,
							cursor: 'pointer',
							userSelect: 'none',
						}}
					>
						<input
							type="checkbox"
							checked={bucketStyle.contiguous}
							onChange={(e) =>
								paintBucketStyle.set({ ...bucketStyle, contiguous: e.target.checked })
							}
							style={{ margin: 0, cursor: 'pointer', accentColor: '#2f80ed' }}
						/>
						<span>Zone contiguë uniquement</span>
					</label>
					<div style={{ fontSize: 10.5, opacity: 0.72, lineHeight: 1.4 }}>
						Clique à l&apos;intérieur d&apos;une zone (SVG importé ou tracés superposés, ex. boucle infinie) pour la remplir.
					</div>
					<PaintBucketLayersSection
						editor={editor}
						layers={paintBucketLayers}
						defaultBgColor={bucketStyle.color}
						tolerance={bucketStyle.tolerance}
					/>
				</div>
			)}

			{/* Calques de remplissage Seau associés au SVG sélectionné (avec retrait rapide du fond) */}
			{!isPaintBucketTool && isSvgOnlySelection && paintBucketLayers.length > 0 && (
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 8,
						padding: '8px 10px',
						borderRadius: 'var(--tl-radius-2, 6px)',
						background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
					}}
				>
					<div style={{ fontSize: 11, fontWeight: 600 }}>Remplissages Seau</div>
					<PaintBucketLayersSection
						editor={editor}
						layers={paintBucketLayers}
						targetShapeId={selectedSvgTargetId}
						defaultBgColor={bucketStyle.color}
						tolerance={bucketStyle.tolerance}
					/>
				</div>
			)}

			{/* Section Contour */}
			{!isPaintBucketTool && (
			<>
			<CollapsibleSection
				title="Contour"
				enabled={style.strokeEnabled}
				onToggle={(strokeEnabled) => update({ strokeEnabled })}
			>
				<ColorSelector
					label="Couleur"
					value={style.stroke}
					onChange={(stroke) => update({ stroke })}
				/>
				<SliderRow
					label="Opacité"
					value={style.strokeOpacity}
					min={0}
					max={1}
					step={0.01}
					display={percent(style.strokeOpacity)}
					onChange={(strokeOpacity) => update({ strokeOpacity })}
				/>
				<SliderRow
					label="Épaisseur"
					value={style.strokeWidth}
					min={MIN_STROKE_WIDTH}
					max={Math.max(MAX_STROKE_WIDTH, style.strokeWidth)}
					step={0.25}
					display={`${style.strokeWidth} px`}
					onChange={(strokeWidth) => update({ strokeWidth })}
				/>
				<div style={rowStyle}>
					<span style={{ fontSize: 11, fontWeight: 500 }}>Bouts</span>
					<div style={{ display: 'flex', gap: 4 }}>
						<button
							type="button"
							title="Bouts carrés / plats avec arêtes nettes (Stabilo)"
							onClick={() => update({ strokeLinecap: 'square' })}
							style={{
								padding: '3px 8px',
								fontSize: 11,
								borderRadius: 4,
								border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
								background:
									(style.strokeLinecap ?? activeLinecap) === 'square'
										? 'var(--tl-color-selected, #2f80ed)'
										: 'transparent',
								color: (style.strokeLinecap ?? activeLinecap) === 'square' ? '#ffffff' : 'inherit',
								cursor: 'pointer',
								fontWeight: (style.strokeLinecap ?? activeLinecap) === 'square' ? 600 : 400,
							}}
						>
							Carrés / Plats
						</button>
						<button
							type="button"
							title="Bouts arrondis classiques"
							onClick={() => update({ strokeLinecap: 'round' })}
							style={{
								padding: '3px 8px',
								fontSize: 11,
								borderRadius: 4,
								border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
								background:
									(style.strokeLinecap ?? activeLinecap) === 'round'
										? 'var(--tl-color-selected, #2f80ed)'
										: 'transparent',
								color: (style.strokeLinecap ?? activeLinecap) === 'round' ? '#ffffff' : 'inherit',
								cursor: 'pointer',
								fontWeight: (style.strokeLinecap ?? activeLinecap) === 'round' ? 600 : 400,
							}}
						>
							Arrondis
						</button>
					</div>
				</div>
			</CollapsibleSection>

			{/* Section Remplissage */}
			<CollapsibleSection
				title="Remplissage"
				enabled={style.fillEnabled}
				onToggle={(fillEnabled) => update({ fillEnabled })}
			>
				<ColorSelector
					label="Couleur"
					value={style.fill}
					onChange={(fill) => update({ fill })}
				/>
				<SliderRow
					label="Opacité"
					value={style.fillOpacity}
					min={0}
					max={1}
					step={0.01}
					display={percent(style.fillOpacity)}
					onChange={(fillOpacity) => update({ fillOpacity })}
				/>
			</CollapsibleSection>

			{/* Section Opacité globale & Flou */}
			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					gap: 8,
					padding: '8px 10px',
					borderRadius: 'var(--tl-radius-2, 6px)',
					background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
				}}
			>
				{(hasVectors || hasSvgImages) && (
					<SliderRow
						label="Opacité"
						value={avgShapeOpacity}
						min={0}
						max={1}
						step={0.01}
						display={percent(avgShapeOpacity)}
						onChange={updateOverallOpacity}
					/>
				)}
				{!isSvgOnlySelection && (
					<SliderRow
						label="Flou"
						value={style.blur}
						min={0}
						max={MAX_BLUR}
						step={0.5}
						display={`${style.blur} px`}
						onChange={(blur) => update({ blur })}
					/>
				)}
				{hasSvgImages && hasSvgOverrides && (
					<button
						type="button"
						onClick={resetSvgColors}
						style={{
							marginTop: 2,
							padding: '5px 8px',
							fontSize: 11,
							fontWeight: 500,
							borderRadius: 4,
							border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.35))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						Réinitialiser les couleurs d’origine
					</button>
				)}
			</div>
			</>
			)}

			{/* Bibliothèque de tampons / icônes (affichée quand l'outil tampon est actif ou toujours accessible) */}
			{isStampTool ? (
				<div
					style={{
						padding: '8px 10px',
						borderRadius: 'var(--tl-radius-2, 6px)',
						background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.06))',
					}}
				>
					<IconLibrary />
				</div>
			) : (
				<details
					style={{
						padding: '4px 8px',
						borderRadius: 'var(--tl-radius-2, 6px)',
						background: 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.04))',
						fontSize: 11,
					}}
				>
					<summary style={{ cursor: 'pointer', fontWeight: 600, padding: '4px 0' }}>
						Bibliothèque de tampons
					</summary>
					<div style={{ marginTop: 8 }}>
						<IconLibrary />
					</div>
				</details>
			)}
		</div>
	)
}

function PaintBucketLayersSection(props: {
	editor: Editor
	layers: PaintBucketFillLayer[]
	targetShapeId?: TLImageShape['id']
	defaultBgColor: string
	tolerance: number
}) {
	const { editor, layers, targetShapeId, defaultBgColor, tolerance } = props
	const exteriorLayers = layers.filter((layer) => layer.isExterior)
	const [eraseColor, setEraseColor] = useState(
		() => exteriorLayers[0]?.color ?? defaultBgColor
	)
	const [statusMsg, setStatusMsg] = useState('')
	const [isBusy, setIsBusy] = useState(false)

	useEffect(() => {
		if (exteriorLayers.length > 0) {
			setEraseColor(exteriorLayers[0].color)
		}
	}, [exteriorLayers.length, exteriorLayers[0]?.color])

	useEffect(() => {
		if (!statusMsg) return
		const id = window.setTimeout(() => setStatusMsg(''), 4500)
		return () => window.clearTimeout(id)
	}, [statusMsg])

	if (layers.length === 0) return null

	const handleRemoveBg = () => {
		const removed = removeExteriorPaintBucketFills(editor, targetShapeId)
		setStatusMsg(
			removed > 0
				? `Fond retiré (sans BG) — ${removed} calque${removed > 1 ? 's' : ''} supprimé${removed > 1 ? 's' : ''}.`
				: 'Aucun calque de fond extérieur détecté.'
		)
	}

	const handleEraseBgColor = () => {
		if (isBusy) return
		setIsBusy(true)
		void eraseBackgroundColorFromFills(editor, eraseColor, tolerance, targetShapeId)
			.then((res) => {
				if (res.removedLayers === 0 && res.cleanedLayers === 0) {
					setStatusMsg(`Aucun fond « ${eraseColor} » détecté sur les bords.`)
				} else {
					const parts: string[] = []
					if (res.removedLayers > 0) {
						parts.push(`${res.removedLayers} calque(s) supprimé(s)`)
					}
					if (res.cleanedLayers > 0) {
						parts.push(
							`${res.cleanedLayers} nettoyé(s) (${res.cleanedEdgePixels} px bord AA)`
						)
					}
					setStatusMsg(`Sans BG : ${parts.join(', ')}.`)
				}
			})
			.finally(() => setIsBusy(false))
	}

	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 2 }}>
			{/* Bouton principal : Retirer le fond (Sans BG) */}
			{exteriorLayers.length > 0 && (
				<button
					type="button"
					onClick={handleRemoveBg}
					style={{
						padding: '6px 8px',
						fontSize: 11,
						fontWeight: 600,
						borderRadius: 5,
						border: '1px solid #e03131',
						background: 'rgba(224, 49, 49, 0.1)',
						color: '#c92a2a',
						cursor: 'pointer',
					}}
				>
					Retirer le fond — Sans BG ({exteriorLayers.length})
				</button>
			)}

			{/* Liste des calques (extérieur vs intérieur) avec masquer/afficher et suppression */}
			<div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto' }}>
				{layers.map((layer) => (
					<div
						key={layer.id}
						style={{
							display: 'flex',
							alignItems: 'center',
							gap: 6,
							padding: '4px 6px',
							borderRadius: 4,
							border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.25))',
							background: 'var(--tl-color-panel, #ffffff)',
							opacity: layer.hidden ? 0.55 : 1,
							fontSize: 10.5,
						}}
					>
						<span
							title={layer.color}
							style={{
								width: 12,
								height: 12,
								borderRadius: 3,
								background: layer.color,
								border: '1px solid rgba(0, 0, 0, 0.25)',
								flexShrink: 0,
							}}
						/>
						<span
							style={{
								flex: 1,
								minWidth: 0,
								overflow: 'hidden',
								textOverflow: 'ellipsis',
								whiteSpace: 'nowrap',
								fontWeight: 500,
							}}
						>
							{layer.isExterior ? 'Fond extérieur' : 'Intérieur'}
						</span>
						<span
							style={{
								fontSize: 9,
								padding: '1px 4px',
								borderRadius: 3,
								fontWeight: 600,
								background: layer.isExterior
									? 'rgba(224, 49, 49, 0.14)'
									: 'rgba(47, 158, 68, 0.14)',
								color: layer.isExterior ? '#c92a2a' : '#2b8a3e',
								flexShrink: 0,
							}}
						>
							{layer.isExterior ? 'BG' : 'Int.'}
						</span>
						<button
							type="button"
							title={layer.hidden ? 'Afficher ce calque' : 'Masquer ce calque'}
							aria-label={layer.hidden ? 'Afficher' : 'Masquer'}
							onClick={() => togglePaintBucketFillVisibility(editor, layer.id)}
							style={{
								padding: '1px 5px',
								fontSize: 9.5,
								borderRadius: 3,
								border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
								background: 'transparent',
								color: 'inherit',
								cursor: 'pointer',
								flexShrink: 0,
							}}
						>
							{layer.hidden ? 'Voir' : 'Masq.'}
						</button>
						<button
							type="button"
							title="Supprimer ce calque"
							aria-label="Supprimer ce calque"
							onClick={() => removePaintBucketFillById(editor, layer.id)}
							style={{
								width: 18,
								height: 18,
								padding: 0,
								fontSize: 12,
								lineHeight: '16px',
								borderRadius: 3,
								border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
								background: 'transparent',
								color: 'inherit',
								cursor: 'pointer',
								flexShrink: 0,
							}}
						>
							×
						</button>
					</div>
				))}
			</div>

			{/* Effacer une couleur de fond (avec nettoyage anti-halo des bords) */}
			<div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
				<input
					type="color"
					aria-label="Couleur de fond à effacer"
					title="Couleur de fond à effacer"
					value={HEX.test(eraseColor) ? eraseColor : '#ffffff'}
					onChange={(e) => setEraseColor(e.target.value)}
					style={{
						width: 24,
						height: 24,
						padding: 0,
						border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.35))',
						borderRadius: 4,
						background: 'transparent',
						cursor: 'pointer',
						flexShrink: 0,
					}}
				/>
				<button
					type="button"
					disabled={isBusy}
					title="Supprime la couleur choisie depuis les bords avec nettoyage anti-halo AA"
					onClick={handleEraseBgColor}
					style={{
						flex: 1,
						padding: '5px 7px',
						fontSize: 10.5,
						fontWeight: 500,
						borderRadius: 4,
						border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.35))',
						background: 'transparent',
						color: 'inherit',
						cursor: isBusy ? 'wait' : 'pointer',
					}}
				>
					{isBusy ? 'Nettoyage…' : 'Effacer couleur de fond'}
				</button>
			</div>

			{statusMsg && (
				<div style={{ fontSize: 10, opacity: 0.85, lineHeight: 1.35, color: '#1971c2' }}>
					{statusMsg}
				</div>
			)}

			<button
				type="button"
				onClick={() => removePaintBucketFills(editor, targetShapeId)}
				style={{
					padding: '5px 8px',
					fontSize: 10.5,
					fontWeight: 500,
					borderRadius: 4,
					border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.35))',
					background: 'transparent',
					color: 'inherit',
					cursor: 'pointer',
				}}
			>
				Réinitialiser les remplissages ({layers.length})
			</button>
		</div>
	)
}

// Composant StylePanel dynamique qui bascule automatiquement entre le panneau Tldraw natif
// et le panneau de réglages personnalisés selon l'outil ou le tracé sélectionné
export const CustomStylePanel = memo(function CustomStylePanel(props: TLUiStylePanelProps) {
	const editor = useEditor()
	const isCustom = useValue('isCustomToolOrShape', () => isCustomToolOrShape(editor), [editor])

	if (isCustom) {
		return <VectorPropertiesPanel isMobile={props.isMobile} />
	}

	return <DefaultStylePanel {...props} />
})
