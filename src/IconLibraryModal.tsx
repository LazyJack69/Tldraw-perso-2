import { type FormEvent, useEffect, useRef, useState } from 'react'
import { type LibraryIcon } from './data/iconLibrary'
import { encodeSvgDataUrl } from './svgRecolor'

const checkerboardBg =
	'repeating-conic-gradient(rgba(128,128,128,0.14) 0% 25%, transparent 0% 50%) 0 0 / 12px 12px'

export function IconLibraryModal(props: {
	icons: LibraryIcon[]
	hasSelection: boolean
	onSelectIcon(icon: LibraryIcon): void
	onDeleteCustomIcon(icon: LibraryIcon): void
	onAddSelection(): void
	onClose(): void
}) {
	const { icons, hasSelection, onSelectIcon, onDeleteCustomIcon, onAddSelection, onClose } = props
	const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault()
				onClose()
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [onClose])

	const builtInCount = icons.filter((icon) => !icon.isCustom).length
	const customCount = icons.length - builtInCount

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Importer depuis les icônes"
			style={{
				position: 'fixed',
				inset: 0,
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				padding: 20,
				background: 'rgba(0, 0, 0, 0.45)',
				zIndex: 1850,
				fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
			}}
			onPointerDown={(e) => {
				e.stopPropagation()
				if (e.target === e.currentTarget) onClose()
			}}
		>
			<div
				style={{
					width: '100%',
					maxWidth: 640,
					maxHeight: '85vh',
					display: 'flex',
					flexDirection: 'column',
					gap: 12,
					padding: 18,
					borderRadius: 12,
					background: 'var(--tl-color-panel, #ffffff)',
					color: 'var(--tl-color-text, #1d1d1d)',
					border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
					boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
					overflow: 'hidden',
				}}
				onPointerDown={(e) => e.stopPropagation()}
			>
				{/* En-tête */}
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
					<div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
						<h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Importer depuis les icônes</h2>
						<span
							style={{
								fontSize: 10,
								padding: '2px 7px',
								borderRadius: 4,
								background: 'var(--tl-color-muted-1, rgba(128,128,128,0.14))',
								fontWeight: 600,
								whiteSpace: 'nowrap',
							}}
						>
							{builtInCount} intégrée{builtInCount > 1 ? 's' : ''} · {customCount} perso
						</span>
					</div>
					<button
						type="button"
						aria-label="Fermer la bibliothèque d'icônes"
						onClick={onClose}
						style={{
							width: 28,
							height: 28,
							padding: 0,
							fontSize: 16,
							lineHeight: 1,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						×
					</button>
				</div>

				<div style={{ fontSize: 11, opacity: 0.72 }}>
					Clique sur une icône pour l’insérer au centre du canvas. Elle reste entièrement modifiable
					(Éléments, Couleurs et Seau de peinture).
				</div>

				{/* Grille d'icônes */}
				<div
					style={{
						overflowY: 'auto',
						padding: 4,
						margin: -4,
						minHeight: 120,
					}}
				>
					{icons.length === 0 ? (
						<div style={{ padding: 28, textAlign: 'center', fontSize: 12, opacity: 0.65 }}>
							Aucune icône disponible pour le moment.
						</div>
					) : (
						<div
							style={{
								display: 'grid',
								gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
								gap: 10,
							}}
						>
							{icons.map((icon) => {
								const isConfirmingDelete = pendingDeleteId === icon.id
								return (
									<div
										key={icon.id}
										style={{
											position: 'relative',
											display: 'flex',
											flexDirection: 'column',
											borderRadius: 8,
											border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
											background: 'var(--tl-color-panel, #ffffff)',
											overflow: 'hidden',
										}}
									>
										<button
											type="button"
											title={`Insérer « ${icon.label} » sur le canvas`}
											onClick={() => onSelectIcon(icon)}
											style={{
												display: 'flex',
												flexDirection: 'column',
												alignItems: 'center',
												gap: 6,
												padding: '10px 8px 8px',
												border: 'none',
												background: 'transparent',
												color: 'inherit',
												cursor: 'pointer',
												width: '100%',
												minWidth: 0,
											}}
										>
											<div
												style={{
													width: 64,
													height: 64,
													borderRadius: 6,
													background: checkerboardBg,
													display: 'flex',
													alignItems: 'center',
													justifyContent: 'center',
													padding: 6,
													boxSizing: 'border-box',
												}}
											>
												<img
													src={encodeSvgDataUrl(icon.svg)}
													alt={icon.label}
													draggable={false}
													style={{
														maxWidth: '100%',
														maxHeight: '100%',
														objectFit: 'contain',
														pointerEvents: 'none',
													}}
												/>
											</div>
											<span
												style={{
													fontSize: 11,
													fontWeight: 500,
													lineHeight: 1.25,
													maxWidth: '100%',
													overflow: 'hidden',
													textOverflow: 'ellipsis',
													whiteSpace: 'nowrap',
												}}
											>
												{icon.label}
											</span>
										</button>

										{/* Badge source */}
										<span
											style={{
												position: 'absolute',
												top: 5,
												left: 5,
												fontSize: 9,
												fontWeight: 600,
												padding: '1px 5px',
												borderRadius: 3,
												background: icon.isCustom
													? 'rgba(47, 128, 237, 0.14)'
													: 'var(--tl-color-muted-1, rgba(128,128,128,0.14))',
												color: icon.isCustom ? '#1971c2' : 'inherit',
												pointerEvents: 'none',
											}}
										>
											{icon.isCustom ? 'Perso' : 'Intégrée'}
										</span>

										{/* Suppression uniquement pour les icônes ajoutées par l'utilisateur */}
										{icon.isCustom && (
											<button
												type="button"
												title={
													isConfirmingDelete
														? `Confirmer la suppression de « ${icon.label} »`
														: `Supprimer « ${icon.label} »`
												}
												aria-label={`Supprimer ${icon.label}`}
												onClick={(e) => {
													e.stopPropagation()
													if (isConfirmingDelete) {
														setPendingDeleteId(null)
														onDeleteCustomIcon(icon)
													} else {
														setPendingDeleteId(icon.id)
													}
												}}
												onBlur={() => {
													if (isConfirmingDelete) setPendingDeleteId(null)
												}}
												style={{
													position: 'absolute',
													top: 4,
													right: 4,
													height: 20,
													minWidth: 20,
													padding: isConfirmingDelete ? '0 5px' : 0,
													fontSize: isConfirmingDelete ? 9 : 13,
													fontWeight: 700,
													lineHeight: '18px',
													borderRadius: 4,
													border: isConfirmingDelete
														? '1px solid #c92a2a'
														: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
													background: isConfirmingDelete
														? '#e03131'
														: 'var(--tl-color-panel, #ffffff)',
													color: isConfirmingDelete ? '#ffffff' : 'inherit',
													cursor: 'pointer',
												}}
											>
												{isConfirmingDelete ? 'Suppr. ?' : '×'}
											</button>
										)}
									</div>
								)
							})}
						</div>
					)}
				</div>

				{/* Pied de fenêtre */}
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'space-between',
						gap: 8,
						paddingTop: 8,
						borderTop: '1px solid var(--tl-color-divider, rgba(128,128,128,0.22))',
					}}
				>
					<button
						type="button"
						disabled={!hasSelection}
						title={
							hasSelection
								? 'Exporter la sélection actuelle et l’ajouter à tes icônes'
								: 'Sélectionne d’abord un dessin ou un groupe sur le canvas'
						}
						onClick={onAddSelection}
						style={{
							padding: '7px 12px',
							fontSize: 12,
							fontWeight: 600,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
							background: hasSelection ? '#2f80ed' : 'transparent',
							color: hasSelection ? '#ffffff' : 'inherit',
							opacity: hasSelection ? 1 : 0.45,
							cursor: hasSelection ? 'pointer' : 'not-allowed',
						}}
					>
						+ Ajouter aux icônes
					</button>
					<button
						type="button"
						onClick={onClose}
						style={{
							padding: '7px 14px',
							fontSize: 12,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						Fermer
					</button>
				</div>
			</div>
		</div>
	)
}

export function SaveIconModal(props: {
	svg: string
	viewBox: string
	defaultLabel: string
	error?: string
	onConfirm(label: string): void
	onCancel(): void
}) {
	const { svg, viewBox, defaultLabel, error, onConfirm, onCancel } = props
	const [label, setLabel] = useState(defaultLabel)
	const inputRef = useRef<HTMLInputElement>(null)

	useEffect(() => {
		setLabel(defaultLabel)
	}, [defaultLabel])

	useEffect(() => {
		const id = window.requestAnimationFrame(() => {
			inputRef.current?.focus()
			inputRef.current?.select()
		})
		return () => window.cancelAnimationFrame(id)
	}, [])

	const handleSubmit = (e: FormEvent) => {
		e.preventDefault()
		onConfirm(label.trim() || defaultLabel)
	}

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Ajouter aux icônes"
			style={{
				position: 'fixed',
				inset: 0,
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				padding: 20,
				background: 'rgba(0, 0, 0, 0.45)',
				zIndex: 1900,
				fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
			}}
			onPointerDown={(e) => {
				e.stopPropagation()
				if (e.target === e.currentTarget) onCancel()
			}}
		>
			<form
				onSubmit={handleSubmit}
				style={{
					width: '100%',
					maxWidth: 380,
					display: 'flex',
					flexDirection: 'column',
					gap: 12,
					padding: 18,
					borderRadius: 12,
					background: 'var(--tl-color-panel, #ffffff)',
					color: 'var(--tl-color-text, #1d1d1d)',
					border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
					boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
				}}
				onPointerDown={(e) => e.stopPropagation()}
			>
				<h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Ajouter aux icônes</h2>

				<div
					style={{
						height: 120,
						borderRadius: 8,
						border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.25))',
						background: checkerboardBg,
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						padding: 10,
					}}
				>
					<img
						src={encodeSvgDataUrl(svg)}
						alt="Aperçu de l'icône à enregistrer"
						draggable={false}
						style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
					/>
				</div>

				<label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
					<span style={{ fontWeight: 600 }}>Nom de l’icône</span>
					<input
						ref={inputRef}
						type="text"
						value={label}
						maxLength={60}
						placeholder={defaultLabel}
						onChange={(e) => setLabel(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Escape') {
								e.preventDefault()
								onCancel()
							}
						}}
						style={{
							padding: '7px 10px',
							fontSize: 12,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.4))',
							background: 'var(--tl-color-panel, #ffffff)',
							color: 'inherit',
							outline: 'none',
						}}
					/>
				</label>

				<div style={{ fontSize: 10, opacity: 0.65 }}>
					viewBox : <code>{viewBox}</code> · Stockage local persistant
				</div>

				{error && (
					<div
						role="alert"
						style={{
							fontSize: 11,
							color: '#c92a2a',
							background: 'rgba(224, 49, 49, 0.1)',
							padding: '6px 8px',
							borderRadius: 6,
						}}
					>
						{error}
					</div>
				)}

				<div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
					<button
						type="button"
						onClick={onCancel}
						style={{
							padding: '6px 12px',
							fontSize: 12,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						Annuler
					</button>
					<button
						type="submit"
						style={{
							padding: '6px 14px',
							fontSize: 12,
							fontWeight: 600,
							borderRadius: 6,
							border: 'none',
							background: '#2f80ed',
							color: '#ffffff',
							cursor: 'pointer',
						}}
					>
						Enregistrer
					</button>
				</div>
			</form>
		</div>
	)
}
