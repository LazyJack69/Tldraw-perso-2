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
	type SvgPaintInfo,
	type SvgRecolorOptions,
	applyRecolorToSvgImageShapes,
	getOriginalSvgForAsset,
	getOriginalSvgForAssetSync,
	getSvgImageAssetForShape,
	inspectSvgPaints,
	isSvgImageShape,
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

const CUSTOM_TOOL_IDS = ['pen', 'classic-brush', 'quill', 'vector-arrow', 'stamp', 'stabilo', 'highlighter']

const TOOL_NAMES: Record<string, string> = {
	pen: 'Stylo',
	stabilo: 'Surligneur (Stabilo)',
	highlighter: 'Surligneur',
	'classic-brush': 'Pinceau',
	quill: 'Plume',
	'vector-arrow': 'Flèche',
	stamp: 'Tampon',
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

	const [asyncPaintInfo, setAsyncPaintInfo] = useState<{ assetId: string; info: SvgPaintInfo } | null>(null)

	useEffect(() => {
		if (!primarySvgAsset) return
		const syncSvg = getOriginalSvgForAssetSync(primarySvgAsset)
		if (syncSvg) return
		let cancelled = false
		void getOriginalSvgForAsset(primarySvgAsset).then((svgText) => {
			if (cancelled || !svgText) return
			setAsyncPaintInfo({ assetId: primarySvgAsset.id, info: inspectSvgPaints(svgText) })
		})
		return () => {
			cancelled = true
		}
	}, [primarySvgAsset])

	const svgPaintInfo: SvgPaintInfo | null = primarySvgAsset
		? (() => {
				const syncSvg = getOriginalSvgForAssetSync(primarySvgAsset)
				if (syncSvg) return inspectSvgPaints(syncSvg)
				if (asyncPaintInfo && asyncPaintInfo.assetId === primarySvgAsset.id) {
					return asyncPaintInfo.info
				}
				return {
					hasFill: true,
					hasStroke: true,
					detectedFill: '#1D1D1D',
					detectedStroke: '#1D1D1D',
					detectedStrokeWidth: 2,
				}
			})()
		: null

	const primarySvgMetaStyle: SvgRecolorOptions =
		((primarySvgAsset?.meta as Record<string, unknown> | undefined)?.svgStyle as
			| SvgRecolorOptions
			| undefined) ?? {}

	const hasSvgOverrides = Object.keys(primarySvgMetaStyle).length > 0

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
			? {
					stroke: primarySvgMetaStyle.stroke ?? svgPaintInfo.detectedStroke ?? '#1D1D1D',
					strokeEnabled: primarySvgMetaStyle.strokeEnabled ?? svgPaintInfo.hasStroke,
					strokeOpacity: primarySvgMetaStyle.strokeOpacity ?? 1,
					strokeWidth: primarySvgMetaStyle.strokeWidth ?? svgPaintInfo.detectedStrokeWidth ?? 2,
					strokeLinecap: primarySvgMetaStyle.strokeLinecap ?? 'round',
					strokeLinejoin: primarySvgMetaStyle.strokeLinejoin ?? 'round',
					fill: primarySvgMetaStyle.fill ?? svgPaintInfo.detectedFill ?? '#1D1D1D',
					fillEnabled: primarySvgMetaStyle.fillEnabled ?? svgPaintInfo.hasFill,
					fillOpacity: primarySvgMetaStyle.fillOpacity ?? 1,
					blur: 0,
				}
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
			if (patch.fillEnabled !== undefined) svgPatch.fillEnabled = patch.fillEnabled
			if (patch.fillOpacity !== undefined) svgPatch.fillOpacity = patch.fillOpacity

			void applyRecolorToSvgImageShapes(editor, selectedSvgImages, svgPatch)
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
	const totalSelected = selectedVectors.length + selectedSvgImages.length
	const titleText =
		hasVectors && hasSvgImages
			? `SVG & Tracés (${totalSelected})`
			: isSvgOnlySelection
				? selectedSvgImages.length > 1
					? `SVG importé (${selectedSvgImages.length})`
					: 'SVG importé'
				: hasVectors
					? `Tracé vectoriel (${selectedVectors.length})`
					: (TOOL_NAMES[toolId] ? `Outil ${TOOL_NAMES[toolId]}` : 'Propriétés vectorielles')
	const badgeText = isSvgOnlySelection ? 'SVG' : 'Vectoriel'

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
				display: 'flex',
				flexDirection: 'column',
				gap: 10,
				maxHeight: 'calc(100vh - 120px)',
				overflowY: 'auto',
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

			{/* Section Contour */}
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
