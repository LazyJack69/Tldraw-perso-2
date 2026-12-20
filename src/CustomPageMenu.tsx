import {
	type DragEvent,
	type KeyboardEvent,
	memo,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react'
import { Popover } from 'radix-ui'
import {
	type Editor,
	getIndexAbove,
	getIndexBelow,
	getIndexBetween,
	type IndexKey,
	PageRecordType,
	type TLPageId,
	useContainer,
} from '@tldraw/editor'
import { useEditor, useValue } from 'tldraw'

// Icône chevron bas
function ChevronDownIcon({ size = 14 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block', opacity: 0.75 }}
		>
			<polyline points="6 9 12 15 18 9" />
		</svg>
	)
}

// Icône crayon (modifier / passer en mode édition)
function EditPencilIcon({ size = 16 }: { size?: number }) {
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

// Icône coche (✓ pour valider le mode édition ou indiquer la page active)
function CheckIcon({ size = 16 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.6"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<polyline points="20 6 9 17 4 12" />
		</svg>
	)
}

// Icône plus (+)
function PlusIcon({ size = 18 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ display: 'block' }}
		>
			<line x1="12" y1="5" x2="12" y2="19" />
			<line x1="5" y1="12" x2="19" y2="12" />
		</svg>
	)
}

// Icône poignée de glissement (6 points - drag handle)
function DragGripIcon({ size = 16 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="currentColor"
			style={{ display: 'block', opacity: 0.6 }}
		>
			<circle cx="8" cy="6" r="2.1" />
			<circle cx="16" cy="6" r="2.1" />
			<circle cx="8" cy="12" r="2.1" />
			<circle cx="16" cy="12" r="2.1" />
			<circle cx="8" cy="18" r="2.1" />
			<circle cx="16" cy="18" r="2.1" />
		</svg>
	)
}

// Icône trois points verticaux (⋮)
function DotsVerticalIcon({ size = 16 }: { size?: number }) {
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
			<circle cx="12" cy="6" r="1.3" fill="currentColor" />
			<circle cx="12" cy="12" r="1.3" fill="currentColor" />
			<circle cx="12" cy="18" r="1.3" fill="currentColor" />
		</svg>
	)
}

// Réorganisation dynamique des pages via les index fractionnaires de Tldraw
function reorderPage(editor: Editor, id: TLPageId, from: number, to: number) {
	if (from === to) return

	const pages = editor.getPages()
	let index: IndexKey
	const below = from > to ? pages[to - 1] : pages[to]
	const above = from > to ? pages[to] : pages[to + 1]

	if (below && !above) {
		index = getIndexAbove(below.index)
	} else if (!below && above) {
		index = getIndexBelow(pages[0].index)
	} else if (below && above) {
		index = getIndexBetween(below.index, above.index)
	} else {
		return
	}

	if (index !== pages[from].index) {
		editor.markHistoryStoppingPoint('moving page')
		editor.updatePage({
			id,
			index,
		})
	}
}

export const CustomPageMenu = memo(function CustomPageMenu() {
	const editor = useEditor()
	const container = useContainer()

	// Récupération réactive des pages et de la page courante
	const pages = useValue('pages', () => editor.getPages(), [editor])
	const currentPage = useValue('currentPage', () => editor.getCurrentPage(), [editor])

	// États du menu
	const [isOpen, setIsOpen] = useState(false)
	const [isEditMode, setIsEditMode] = useState(false)
	const [editingPageId, setEditingPageId] = useState<TLPageId | null>(null)
	const [activeMenuPageId, setActiveMenuPageId] = useState<TLPageId | null>(null)

	// États de glisser-déposer (Drag and drop)
	const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
	const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

	// Référence de l'input de renommage en ligne
	const inputRef = useRef<HTMLInputElement>(null)

	// Focus et sélection automatique du texte lors du renommage
	useEffect(() => {
		if (editingPageId && inputRef.current) {
			inputRef.current.focus()
			inputRef.current.select()
		}
	}, [editingPageId])

	// Réinitialisation lors de la fermeture
	const handleOpenChange = useCallback((open: boolean) => {
		setIsOpen(open)
		if (!open) {
			setIsEditMode(false)
			setEditingPageId(null)
			setActiveMenuPageId(null)
			setDraggedIndex(null)
			setDragOverIndex(null)
		}
	}, [])

	// Création d'une nouvelle page
	const handleCreatePage = useCallback(() => {
		editor.markHistoryStoppingPoint('create-page')
		const newId = PageRecordType.createId()
		const newName = `Page ${pages.length + 1}`
		editor.createPage({ name: newName, id: newId })
		editor.setCurrentPage(newId)
	}, [editor, pages.length])

	// Bascule du mode édition / validation dans l'en-tête
	const handleToggleEditMode = useCallback(() => {
		setIsEditMode((prev) => {
			const next = !prev
			if (!next) {
				setEditingPageId(null)
			}
			return next
		})
		setActiveMenuPageId(null)
	}, [])

	// Validation du renommage
	const handleConfirmRename = useCallback(
		(pageId: TLPageId, newName: string) => {
			const trimmed = newName.trim()
			if (trimmed.length > 0) {
				editor.markHistoryStoppingPoint('rename-page')
				editor.renamePage(pageId, trimmed)
			}
			setEditingPageId(null)
		},
		[editor]
	)

	// Duplication d'une page
	const handleDuplicatePage = useCallback(
		(pageId: TLPageId) => {
			editor.markHistoryStoppingPoint('duplicate-page')
			const newId = PageRecordType.createId()
			editor.duplicatePage(pageId, newId)
			editor.setCurrentPage(newId)
			setActiveMenuPageId(null)
		},
		[editor]
	)

	// Suppression d'une page
	const handleDeletePage = useCallback(
		(pageId: TLPageId) => {
			if (pages.length <= 1) return
			editor.markHistoryStoppingPoint('delete-page')
			editor.deletePage(pageId)
			setActiveMenuPageId(null)
		},
		[editor, pages.length]
	)

	// Gestionnaires de Drag and Drop
	const handleDragStart = useCallback((e: DragEvent<HTMLDivElement>, index: number) => {
		setDraggedIndex(index)
		e.dataTransfer.effectAllowed = 'move'
		e.dataTransfer.setData('text/plain', String(index))
	}, [])

	const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>, index: number) => {
		e.preventDefault()
		e.dataTransfer.dropEffect = 'move'
		setDragOverIndex(index)
	}, [])

	const handleDrop = useCallback(
		(e: DragEvent<HTMLDivElement>, targetIndex: number) => {
			e.preventDefault()
			if (draggedIndex !== null && draggedIndex !== targetIndex) {
				const pageToMove = pages[draggedIndex]
				if (pageToMove) {
					reorderPage(editor, pageToMove.id, draggedIndex, targetIndex)
				}
			}
			setDraggedIndex(null)
			setDragOverIndex(null)
		},
		[editor, draggedIndex, pages]
	)

	const handleDragEnd = useCallback(() => {
		setDraggedIndex(null)
		setDragOverIndex(null)
	}, [])

	return (
		<Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
			{/* Déclencheur dans la barre supérieure : Page active + chevron parfaitement aligné */}
			<Popover.Trigger asChild>
				<button
					type="button"
					className="tlui-button tlui-page-menu__trigger"
					data-testid="page-menu.button"
					title={currentPage.name}
					style={{
						display: 'inline-flex',
						alignItems: 'center',
						justifyContent: 'center',
						alignSelf: 'center',
						gap: 6,
						height: 40,
						minHeight: 40,
						margin: 0,
						marginTop: 0,
						marginBottom: 0,
						padding: '0 8px',
						borderRadius: 'var(--tl-radius-2, 6px)',
						background: isOpen ? 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.16))' : 'transparent',
						border: 'none',
						cursor: 'pointer',
						color: 'var(--tl-color-text, #1d1d1d)',
						fontSize: 14,
						fontWeight: 500,
						lineHeight: 'normal',
						boxSizing: 'border-box',
						transition: 'background-color 0.15s ease',
					}}
				>
					<span
						style={{
							maxWidth: 140,
							overflow: 'hidden',
							textOverflow: 'ellipsis',
							whiteSpace: 'nowrap',
							display: 'inline-block',
							verticalAlign: 'middle',
							lineHeight: 'normal',
						}}
					>
						{currentPage.name}
					</span>
					<ChevronDownIcon size={14} />
				</button>
			</Popover.Trigger>

			{/* Panneau de gestion des pages via Portal */}
			<Popover.Portal container={container}>
				<Popover.Content
					side="bottom"
					align="start"
					sideOffset={6}
					collisionPadding={12}
					style={{
						zIndex: 99999,
						minWidth: 260,
						maxWidth: 320,
						background: 'var(--tl-color-panel, #ffffff)',
						color: 'var(--tl-color-text, #1d1d1d)',
						borderRadius: 12,
						boxShadow: 'var(--tl-shadow-2, 0 6px 24px rgba(0, 0, 0, 0.16))',
						border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.18))',
						overflow: 'visible',
					}}
				>
					{/* En-tête : "Pages", icône d'édition / validation et bouton "+" */}
					<div
						style={{
							display: 'flex',
							alignItems: 'center',
							justifyContent: 'space-between',
							padding: '10px 14px 10px 16px',
							userSelect: 'none',
						}}
					>
						<span
							style={{
								fontSize: 15,
								fontWeight: 600,
								letterSpacing: '-0.01em',
							}}
						>
							Pages
						</span>

						<div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
							{/* Bouton de bascule Crayon <-> Coche pour le mode d'édition/réorganisation */}
							<button
								type="button"
								onClick={handleToggleEditMode}
								title={isEditMode ? 'Terminer la réorganisation' : 'Réorganiser / Modifier les pages'}
								style={{
									display: 'inline-flex',
									alignItems: 'center',
									justifyContent: 'center',
									width: 30,
									height: 30,
									borderRadius: 6,
									border: 'none',
									background: isEditMode
										? 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.2))'
										: 'transparent',
									color: 'var(--tl-color-text, #1d1d1d)',
									cursor: 'pointer',
									transition: 'background-color 0.15s ease',
								}}
								onMouseEnter={(e) => {
									e.currentTarget.style.backgroundColor = 'var(--tl-color-muted-1, rgba(128, 128, 128, 0.14))'
								}}
								onMouseLeave={(e) => {
									e.currentTarget.style.backgroundColor = isEditMode
										? 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.2))'
										: 'transparent'
								}}
							>
								{isEditMode ? <CheckIcon size={16} /> : <EditPencilIcon size={16} />}
							</button>

							{/* Bouton '+' pour ajouter une nouvelle page */}
							<button
								type="button"
								onClick={handleCreatePage}
								title="Nouvelle page"
								style={{
									display: 'inline-flex',
									alignItems: 'center',
									justifyContent: 'center',
									width: 30,
									height: 30,
									borderRadius: 6,
									border: 'none',
									background: 'transparent',
									color: 'var(--tl-color-text, #1d1d1d)',
									cursor: 'pointer',
									transition: 'background-color 0.15s ease',
								}}
								onMouseEnter={(e) => {
									e.currentTarget.style.backgroundColor = 'var(--tl-color-muted-1, rgba(128, 128, 128, 0.14))'
								}}
								onMouseLeave={(e) => {
									e.currentTarget.style.backgroundColor = 'transparent'
								}}
							>
								<PlusIcon size={18} />
							</button>
						</div>
					</div>

					{/* Séparateur horizontal */}
					<div
						style={{
							height: 1,
							background: 'var(--tl-color-divider, rgba(128, 128, 128, 0.15))',
						}}
					/>

					{/* Liste des pages réorganisables par glisser-déposer */}
					<div
						style={{
							padding: '6px 8px',
							maxHeight: 290,
							overflowY: 'auto',
							display: 'flex',
							flexDirection: 'column',
							gap: 2,
						}}
					>
						{pages.map((page, index) => {
							const isCurrentPage = page.id === currentPage.id
							const isRenaming = editingPageId === page.id
							const isBeingDragged = draggedIndex === index
							const isOver = dragOverIndex === index && draggedIndex !== index

							return (
								<div
									key={page.id}
									draggable={!isRenaming}
									onDragStart={(e) => handleDragStart(e, index)}
									onDragOver={(e) => handleDragOver(e, index)}
									onDrop={(e) => handleDrop(e, index)}
									onDragEnd={handleDragEnd}
									style={{
										display: 'flex',
										alignItems: 'center',
										justifyContent: 'space-between',
										height: 38,
										padding: '0 6px 0 6px',
										borderRadius: 8,
										background: isOver
											? 'var(--tl-color-muted-1, rgba(128, 128, 128, 0.15))'
											: 'transparent',
										borderTop:
											isOver && draggedIndex !== null && draggedIndex > index
												? '2px solid var(--tl-color-selected, #2f80ed)'
												: '2px solid transparent',
										borderBottom:
											isOver && draggedIndex !== null && draggedIndex < index
												? '2px solid var(--tl-color-selected, #2f80ed)'
												: '2px solid transparent',
										opacity: isBeingDragged ? 0.35 : 1,
										transition: 'background-color 0.12s ease, opacity 0.12s ease',
										position: 'relative',
										cursor: isRenaming ? 'default' : 'grab',
									}}
									onMouseEnter={(e) => {
										if (!isOver && !isBeingDragged) {
											e.currentTarget.style.backgroundColor =
												'var(--tl-color-hover, rgba(128, 128, 128, 0.08))'
										}
									}}
									onMouseLeave={(e) => {
										if (!isOver) {
											e.currentTarget.style.backgroundColor = 'transparent'
										}
									}}
								>
									{isRenaming ? (
										// Mode saisie du nouveau nom
										<div style={{ display: 'flex', alignItems: 'center', flex: 1, paddingLeft: 4 }}>
											<div
												style={{
													width: 22,
													height: 22,
													display: 'flex',
													alignItems: 'center',
													justifyContent: 'center',
													marginRight: 6,
												}}
											>
												<DragGripIcon size={16} />
											</div>
											<input
												ref={inputRef}
												type="text"
												defaultValue={page.name}
												style={{
													flex: 1,
													height: 28,
													padding: '0 6px',
													fontSize: 14,
													fontWeight: 500,
													borderRadius: 5,
													border: '1.5px solid var(--tl-color-selected, #2f80ed)',
													background: 'var(--tl-color-panel, #ffffff)',
													color: 'var(--tl-color-text, #1d1d1d)',
													outline: 'none',
												}}
												onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
													if (e.key === 'Enter') {
														handleConfirmRename(page.id, e.currentTarget.value)
													} else if (e.key === 'Escape') {
														setEditingPageId(null)
													}
												}}
												onBlur={(e) => {
													handleConfirmRename(page.id, e.currentTarget.value)
												}}
											/>
										</div>
									) : (
										// Ligne avec poignée de glissement (drag handle), indicateur actif et nom
										<>
											<div
												style={{
													display: 'flex',
													alignItems: 'center',
													flex: 1,
													minWidth: 0,
													height: '100%',
												}}
											>
												{/* Poignée de déplacement verticale (6 points) */}
												<div
													title="Glisser pour réorganiser"
													style={{
														width: 24,
														height: 24,
														display: 'flex',
														alignItems: 'center',
														justifyContent: 'center',
														cursor: 'grab',
														flexShrink: 0,
														userSelect: 'none',
													}}
													onMouseDown={(e) => {
														// Permet d'initier le drag immédiatement
														e.currentTarget.style.cursor = 'grabbing'
													}}
													onMouseUp={(e) => {
														e.currentTarget.style.cursor = 'grab'
													}}
												>
													<DragGripIcon size={16} />
												</div>

												{/* Zone de sélection / activation de la page */}
												<button
													type="button"
													onClick={() => {
														editor.setCurrentPage(page.id)
													}}
													onDoubleClick={() => {
														setEditingPageId(page.id)
													}}
													style={{
														display: 'flex',
														alignItems: 'center',
														flex: 1,
														minWidth: 0,
														height: '100%',
														border: 'none',
														background: 'transparent',
														color: 'inherit',
														cursor: 'pointer',
														padding: '0 6px',
														textAlign: 'left',
													}}
												>
													{/* En mode édition : mise en surbrillance bleue de la page active (Screenshot 2) */}
													{isEditMode && isCurrentPage ? (
														<span
															style={{
																fontSize: 14,
																fontWeight: 600,
																background: 'var(--tl-color-selected, #2f80ed)',
																color: '#ffffff',
																padding: '2px 8px',
																borderRadius: 4,
																whiteSpace: 'nowrap',
																overflow: 'hidden',
																textOverflow: 'ellipsis',
															}}
														>
															{page.name}
														</span>
													) : (
														/* En mode standard : coche discrète et nom (Screenshot 1) */
														<>
															{!isEditMode && (
																<span
																	style={{
																		width: 18,
																		flexShrink: 0,
																		marginRight: 4,
																		display: 'flex',
																		alignItems: 'center',
																		justifyContent: 'center',
																		opacity: isCurrentPage ? 1 : 0,
																		color: 'currentColor',
																	}}
																>
																	<CheckIcon size={14} />
																</span>
															)}

															<span
																style={{
																	fontSize: 14,
																	fontWeight: isCurrentPage ? 600 : 400,
																	overflow: 'hidden',
																	textOverflow: 'ellipsis',
																	whiteSpace: 'nowrap',
																}}
															>
																{page.name}
															</span>
														</>
													)}
												</button>
											</div>

											{/* Menu d'actions trois points (⋮) */}
											{!isEditMode && (
												<Popover.Root
													open={activeMenuPageId === page.id}
													onOpenChange={(open) => setActiveMenuPageId(open ? page.id : null)}
												>
													<Popover.Trigger asChild>
														<button
															type="button"
															title="Options de la page"
															style={{
																display: 'inline-flex',
																alignItems: 'center',
																justifyContent: 'center',
																width: 28,
																height: 28,
																borderRadius: 6,
																border: 'none',
																background:
																	activeMenuPageId === page.id
																		? 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.2))'
																		: 'transparent',
																color: 'var(--tl-color-text, #1d1d1d)',
																cursor: 'pointer',
																transition: 'background-color 0.12s ease',
																flexShrink: 0,
															}}
															onClick={(e) => {
																e.stopPropagation()
															}}
															onMouseEnter={(e) => {
																e.currentTarget.style.backgroundColor =
																	'var(--tl-color-muted-2, rgba(128, 128, 128, 0.18))'
															}}
															onMouseLeave={(e) => {
																e.currentTarget.style.backgroundColor =
																	activeMenuPageId === page.id
																		? 'var(--tl-color-muted-2, rgba(128, 128, 128, 0.2))'
																		: 'transparent'
															}}
														>
															<DotsVerticalIcon size={16} />
														</button>
													</Popover.Trigger>

													{/* Popover d'options contextuelles */}
													<Popover.Portal container={container}>
														<Popover.Content
															side="right"
															align="start"
															sideOffset={6}
															collisionPadding={10}
															style={{
																zIndex: 100000,
																minWidth: 140,
																padding: 4,
																background: 'var(--tl-color-panel, #ffffff)',
																color: 'var(--tl-color-text, #1d1d1d)',
																borderRadius: 10,
																border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.2))',
																boxShadow: 'var(--tl-shadow-2, 0 4px 18px rgba(0, 0, 0, 0.18))',
																display: 'flex',
																flexDirection: 'column',
																gap: 2,
															}}
														>
															{/* Option : Renommer */}
															<button
																type="button"
																onClick={() => {
																	setActiveMenuPageId(null)
																	setEditingPageId(page.id)
																}}
																style={{
																	display: 'flex',
																	alignItems: 'center',
																	height: 32,
																	padding: '0 12px',
																	fontSize: 14,
																	fontWeight: 500,
																	borderRadius: 6,
																	border: 'none',
																	background: 'transparent',
																	color: 'inherit',
																	cursor: 'pointer',
																	textAlign: 'left',
																	width: '100%',
																	transition: 'background-color 0.1s ease',
																}}
																onMouseEnter={(e) => {
																	e.currentTarget.style.backgroundColor =
																		'var(--tl-color-hover, rgba(128, 128, 128, 0.12))'
																}}
																onMouseLeave={(e) => {
																	e.currentTarget.style.backgroundColor = 'transparent'
																}}
															>
																Renommer
															</button>

															{/* Option : Dupliquer */}
															<button
																type="button"
																onClick={() => {
																	handleDuplicatePage(page.id)
																}}
																style={{
																	display: 'flex',
																	alignItems: 'center',
																	height: 32,
																	padding: '0 12px',
																	fontSize: 14,
																	fontWeight: 500,
																	borderRadius: 6,
																	border: 'none',
																	background: 'transparent',
																	color: 'inherit',
																	cursor: 'pointer',
																	textAlign: 'left',
																	width: '100%',
																	transition: 'background-color 0.1s ease',
																}}
																onMouseEnter={(e) => {
																	e.currentTarget.style.backgroundColor =
																		'var(--tl-color-hover, rgba(128, 128, 128, 0.12))'
																}}
																onMouseLeave={(e) => {
																	e.currentTarget.style.backgroundColor = 'transparent'
																}}
															>
																Dupliquer
															</button>

															{/* Option : Supprimer */}
															{pages.length > 1 && (
																<button
																	type="button"
																	onClick={() => {
																		handleDeletePage(page.id)
																	}}
																	style={{
																		display: 'flex',
																		alignItems: 'center',
																		height: 32,
																		padding: '0 12px',
																		fontSize: 14,
																		fontWeight: 500,
																		borderRadius: 6,
																		border: 'none',
																		background: 'transparent',
																		color: '#e03131',
																		cursor: 'pointer',
																		textAlign: 'left',
																		width: '100%',
																		transition: 'background-color 0.1s ease',
																	}}
																	onMouseEnter={(e) => {
																		e.currentTarget.style.backgroundColor = 'rgba(224, 49, 49, 0.12)'
																	}}
																	onMouseLeave={(e) => {
																		e.currentTarget.style.backgroundColor = 'transparent'
																	}}
																>
																	Supprimer
																</button>
															)}
														</Popover.Content>
													</Popover.Portal>
												</Popover.Root>
											)}
										</>
									)}
								</div>
							)
						})}
					</div>
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	)
})
