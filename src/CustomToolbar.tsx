import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react'
import { Popover } from 'radix-ui'
import { useContainer } from '@tldraw/editor'
import {
	ArrowDownToolbarItem,
	ArrowLeftToolbarItem,
	ArrowRightToolbarItem,
	ArrowToolbarItem,
	ArrowUpToolbarItem,
	AssetToolbarItem,
	CheckBoxToolbarItem,
	CloudToolbarItem,
	DefaultToolbar,
	type DefaultToolbarProps,
	DiamondToolbarItem,
	EllipseToolbarItem,
	EraserToolbarItem,
	FrameToolbarItem,
	HandToolbarItem,
	HeartToolbarItem,
	HexagonToolbarItem,
	HighlightToolbarItem,
	LaserToolbarItem,
	LineToolbarItem,
	NoteToolbarItem,
	OvalToolbarItem,
	RectangleToolbarItem,
	RhombusToolbarItem,
	SelectToolbarItem,
	StarToolbarItem,
	TextToolbarItem,
	ToolbarItem,
	TriangleToolbarItem,
	XBoxToolbarItem,
	useEditor,
	useValue,
} from 'tldraw'

// Icône carrée SVG personnalisée pour le Tampon
export function StampSquareIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<rect x="3" y="3" width="18" height="18" rx="3.5" />
			<rect x="7.5" y="7.5" width="9" height="9" rx="1.5" fill="currentColor" fillOpacity={0.25} />
		</svg>
	)
}

// Icône Stylo
export function PenIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
		</svg>
	)
}

// Icône Pinceau
export function BrushIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" />
			<path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z" />
		</svg>
	)
}

// Icône Plume calligraphique
export function QuillIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="M19 3a2.5 2.5 0 0 0-2.5 2.5v.5L6 16.5 3 21l4.5-3 10.5-10.5h.5A2.5 2.5 0 0 0 21 5a2.5 2.5 0 0 0-2-2z" />
			<path d="m14 8 2 2" />
		</svg>
	)
}

// Icône Flèche vectorielle
export function ArrowVectorIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<line x1="5" y1="19" x2="19" y2="5" />
			<polyline points="9 5 19 5 19 15" />
		</svg>
	)
}

// Icône Dessin libre
export function FreehandIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="M4 20h4l10.5-10.5a2.828 2.828 0 1 0-4-4L4 16v4z" />
			<path d="M13.5 6.5l4 4" />
		</svg>
	)
}

// Icône Surligneur / Stabilo (marqueur biseauté)
export function HighlighterIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="m9 11-6 6v3h3l6-6" />
			<path d="m22 7-4.5-4.5a2.12 2.12 0 0 0-3 0L10 7l7 7 4.5-4.5a2.12 2.12 0 0 0 0-3z" />
			<line x1="2" y1="22" x2="6" y2="22" strokeWidth="2.5" />
		</svg>
	)
}

// Icône Seau de peinture (flood-fill)
export function PaintBucketIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" />
			<path d="m5 2 5 5" />
			<path d="M2 13h15" />
			<path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" fill="currentColor" />
		</svg>
	)
}

export interface DrawingSubTool {
	id: string
	label: string
	description: string
	kbd?: string
	icon: (size?: number) => ReactNode
}

// Les outils de tracé groupés sous le bouton de dessin principal (le Tampon en est exclu conformément à la consigne)
export const DRAWING_TOOLS: DrawingSubTool[] = [
	{
		id: 'pen',
		label: 'Stylo',
		description: 'Tracé vectoriel lisse et précis',
		kbd: 'P',
		icon: (s) => <PenIcon size={s} />,
	},
	{
		id: 'stabilo',
		label: 'Surligneur (Stabilo)',
		description: 'Bouts plats / carrés et semi-transparence',
		kbd: 'H',
		icon: (s) => <HighlighterIcon size={s} />,
	},
	{
		id: 'classic-brush',
		label: 'Pinceau',
		description: 'Épaisseur dynamique sensible à la vitesse',
		kbd: 'B',
		icon: (s) => <BrushIcon size={s} />,
	},
	{
		id: 'quill',
		label: 'Plume',
		description: 'Calligraphie à bec biseauté',
		kbd: 'Q',
		icon: (s) => <QuillIcon size={s} />,
	},
	{
		id: 'vector-arrow',
		label: 'Flèche',
		description: 'Flèche directionnelle vectorielle',
		kbd: 'A',
		icon: (s) => <ArrowVectorIcon size={s} />,
	},
	{
		id: 'draw',
		label: 'Dessin libre',
		description: 'Outil de dessin natif Tldraw',
		kbd: 'D',
		icon: (s) => <FreehandIcon size={s} />,
	},
]

export const DRAWING_TOOL_IDS = DRAWING_TOOLS.map((t) => t.id)

// Bouton de dessin groupé avec sous-menu au survol et au clic
export function GroupedDrawToolbarItem() {
	const editor = useEditor()
	const container = useContainer()
	const currentToolId = useValue('currentToolId', () => editor.getCurrentToolId(), [editor])
	const [lastDrawingToolId, setLastDrawingToolId] = useState<string>('pen')
	const [isMenuOpen, setIsMenuOpen] = useState(false)
	const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	// Met à jour le dernier outil de tracé utilisé
	useEffect(() => {
		if (DRAWING_TOOL_IDS.includes(currentToolId)) {
			setLastDrawingToolId(currentToolId)
		}
	}, [currentToolId])

	const isGroupActive = DRAWING_TOOL_IDS.includes(currentToolId)
	const activeTool =
		DRAWING_TOOLS.find((t) => t.id === (isGroupActive ? currentToolId : lastDrawingToolId)) ??
		DRAWING_TOOLS[0]

	const clearTimers = () => {
		if (hoverTimeoutRef.current) {
			clearTimeout(hoverTimeoutRef.current)
			hoverTimeoutRef.current = null
		}
		if (closeTimeoutRef.current) {
			clearTimeout(closeTimeoutRef.current)
			closeTimeoutRef.current = null
		}
	}

	// Déclenchement au survol du bouton
	const handleButtonPointerEnter = () => {
		if (closeTimeoutRef.current) {
			clearTimeout(closeTimeoutRef.current)
			closeTimeoutRef.current = null
		}
		if (!hoverTimeoutRef.current) {
			hoverTimeoutRef.current = setTimeout(() => {
				setIsMenuOpen(true)
			}, 150)
		}
	}

	const handleButtonPointerLeave = () => {
		if (hoverTimeoutRef.current) {
			clearTimeout(hoverTimeoutRef.current)
			hoverTimeoutRef.current = null
		}
		if (!closeTimeoutRef.current) {
			closeTimeoutRef.current = setTimeout(() => {
				setIsMenuOpen(false)
			}, 260)
		}
	}

	// Maintien du menu tant que la souris le survole
	const handleMenuPointerEnter = () => {
		if (closeTimeoutRef.current) {
			clearTimeout(closeTimeoutRef.current)
			closeTimeoutRef.current = null
		}
	}

	const handleMenuPointerLeave = () => {
		if (closeTimeoutRef.current) {
			clearTimeout(closeTimeoutRef.current)
		}
		closeTimeoutRef.current = setTimeout(() => {
			setIsMenuOpen(false)
		}, 260)
	}

	const handleMainButtonClick = () => {
		clearTimers()
		if (isGroupActive) {
			// Si un outil de dessin est déjà actif, un clic ouvre/ferme le menu pour faciliter le changement
			setIsMenuOpen((prev) => !prev)
		} else {
			// Si un autre outil (sélection, gomme, etc.) était actif, active immédiatement le tracé
			editor.setCurrentTool(activeTool.id)
			setIsMenuOpen(false)
		}
	}

	const handleSelectTool = useCallback(
		(toolId: string) => {
			clearTimers()
			setLastDrawingToolId(toolId)
			editor.setCurrentTool(toolId)
			setIsMenuOpen(false)
		},
		[editor]
	)

	return (
		<Popover.Root open={isMenuOpen} onOpenChange={setIsMenuOpen}>
			<Popover.Trigger asChild>
				<button
					type="button"
					className="tlui-button tlui-button__icon tlui-button__tool"
					aria-pressed={isGroupActive ? 'true' : 'false'}
					data-isactive={isGroupActive}
					data-testid="tools.grouped-draw"
					data-value={activeTool.id}
					title={`${activeTool.label} (${activeTool.kbd ?? 'Dessin'}) — Survoler ou cliquer pour choisir l'outil de tracé`}
					onClick={handleMainButtonClick}
					onPointerEnter={handleButtonPointerEnter}
					onPointerLeave={handleButtonPointerLeave}
					style={{
						position: 'relative',
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						cursor: 'pointer',
					}}
				>
					{activeTool.icon(18)}

					{/* Petit indicateur d'expansion discret dans le coin inférieur */}
					<span
						style={{
							position: 'absolute',
							bottom: 3,
							right: 3,
							width: 0,
							height: 0,
							borderLeft: '3px solid transparent',
							borderRight: '3px solid transparent',
							borderBottom: `4px solid currentColor`,
							opacity: isGroupActive ? 0.9 : 0.6,
							pointerEvents: 'none',
						}}
					/>
				</button>
			</Popover.Trigger>

			<Popover.Portal container={container}>
				<Popover.Content
					side="top"
					align="center"
					sideOffset={8}
					collisionPadding={8}
					onPointerEnter={handleMenuPointerEnter}
					onPointerLeave={handleMenuPointerLeave}
					onPointerDownOutside={() => setIsMenuOpen(false)}
					style={{
						zIndex: 99999,
						minWidth: 210,
						padding: 6,
						borderRadius: 'var(--tl-radius-3, 10px)',
						background: 'var(--tl-color-panel, #ffffff)',
						color: 'var(--tl-color-text, #1d1d1d)',
						boxShadow: 'var(--tl-shadow-2, 0 4px 20px rgba(0, 0, 0, 0.22))',
						border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.2))',
						display: 'flex',
						flexDirection: 'column',
						gap: 2,
					}}
				>
					<div
						style={{
							padding: '4px 8px 6px',
							fontSize: 10,
							fontWeight: 600,
							textTransform: 'uppercase',
							letterSpacing: '0.05em',
							color: 'var(--tl-color-muted-2, #888)',
							borderBottom: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.15))',
							marginBottom: 3,
						}}
					>
						Outils de tracé
					</div>

					{DRAWING_TOOLS.map((tool) => {
						const isSelected = currentToolId === tool.id
						return (
							<button
								key={tool.id}
								type="button"
								onClick={() => handleSelectTool(tool.id)}
								style={{
									display: 'flex',
									alignItems: 'center',
									gap: 10,
									padding: '7px 10px',
									borderRadius: 'var(--tl-radius-2, 6px)',
									border: 'none',
									background: isSelected ? 'var(--tl-color-selected, #2f80ed)' : 'transparent',
									color: isSelected ? 'var(--tl-color-selected-contrast, #ffffff)' : 'inherit',
									cursor: 'pointer',
									textAlign: 'left',
									transition: 'background-color 0.1s ease',
									width: '100%',
								}}
								onMouseEnter={(e) => {
									if (!isSelected) {
										e.currentTarget.style.backgroundColor = 'var(--tl-color-hover, rgba(128, 128, 128, 0.12))'
									}
								}}
								onMouseLeave={(e) => {
									if (!isSelected) {
										e.currentTarget.style.backgroundColor = 'transparent'
									}
								}}
							>
								<span
									style={{
										display: 'inline-flex',
										alignItems: 'center',
										justifyContent: 'center',
										width: 22,
										height: 22,
										flexShrink: 0,
									}}
								>
									{tool.icon(17)}
								</span>

								<div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
									<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
										<span style={{ fontWeight: isSelected ? 600 : 500, fontSize: 13 }}>{tool.label}</span>
										{tool.kbd && (
											<span
												style={{
													fontSize: 10,
													padding: '1px 5px',
													borderRadius: 4,
													background: isSelected ? 'rgba(255, 255, 255, 0.25)' : 'var(--tl-color-muted-1, rgba(128, 128, 128, 0.15))',
													fontFamily: 'monospace',
													fontWeight: 500,
												}}
											>
												{tool.kbd}
											</span>
										)}
									</div>
									<span
										style={{
											fontSize: 11,
											opacity: isSelected ? 0.9 : 0.65,
											whiteSpace: 'nowrap',
											overflow: 'hidden',
											textOverflow: 'ellipsis',
										}}
									>
										{tool.description}
									</span>
								</div>
							</button>
						)
					})}
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	)
}

// Outil Tampon autonome avec sa propre icône carrée dédiée
export function StampToolbarItem() {
	return <ToolbarItem tool="stamp" />
}

// Outil Seau de peinture accessible directement dans la barre d'outils
export function PaintBucketToolbarItem() {
	const editor = useEditor()
	const isActive = useValue(
		'isPaintBucketActive',
		() => editor.getCurrentToolId() === 'paint-bucket',
		[editor]
	)
	return (
		<button
			type="button"
			className="tlui-button tlui-button__icon tlui-button__tool"
			aria-pressed={isActive ? 'true' : 'false'}
			data-isactive={isActive}
			data-testid="tools.paint-bucket"
			title="Seau de peinture (G) — Remplir une zone fermée ou superposée"
			onClick={() => editor.setCurrentTool('paint-bucket')}
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				cursor: 'pointer',
			}}
		>
			<PaintBucketIcon size={18} />
		</button>
	)
}

// Contenu complet de la barre d'outils intégrant le bouton de dessin groupé, le Seau de peinture et le Tampon dans le panneau des formes/outils
export function CustomToolbarContent() {
	return (
		<>
			<SelectToolbarItem />
			<HandToolbarItem />
			{/* Bouton de dessin groupé regroupant Stylo, Pinceau, Plume, Flèche et Dessin libre */}
			<GroupedDrawToolbarItem />
			<PaintBucketToolbarItem />
			<EraserToolbarItem />
			<ArrowToolbarItem />
			<TextToolbarItem />
			<NoteToolbarItem />
			<AssetToolbarItem />

			{/* Formes et outils dans le panneau étendu */}
			<RectangleToolbarItem />
			<EllipseToolbarItem />
			<TriangleToolbarItem />
			<DiamondToolbarItem />

			<HexagonToolbarItem />
			<OvalToolbarItem />
			<RhombusToolbarItem />
			<StarToolbarItem />

			<CloudToolbarItem />
			<HeartToolbarItem />
			<XBoxToolbarItem />
			<CheckBoxToolbarItem />

			<ArrowLeftToolbarItem />
			<ArrowUpToolbarItem />
			<ArrowDownToolbarItem />
			<ArrowRightToolbarItem />

			<LineToolbarItem />
			<HighlightToolbarItem />
			<LaserToolbarItem />
			<FrameToolbarItem />

			{/* Outil Tampon déplacé dans le panneau étendu des formes/outils avec sa propre icône carrée distincte */}
			<StampToolbarItem />
		</>
	)
}

// Composant Toolbar complet pour Tldraw
export function CustomToolbar(props: DefaultToolbarProps) {
	return (
		<DefaultToolbar {...props}>
			<CustomToolbarContent />
		</DefaultToolbar>
	)
}
