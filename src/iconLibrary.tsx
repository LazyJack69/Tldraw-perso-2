import { type CSSProperties, useState } from 'react'
import {
	ArrangeMenuSubmenu,
	ClipboardMenuGroup,
	CopyAsMenuGroup,
	DefaultContextMenu,
	EditMenuSubmenu,
	type Editor,
	ExportAsMenuGroup,
	ReorderMenuSubmenu,
	SelectAllMenuItem,
	type TLContent,
	type TLShape,
	type TLUiContextMenuProps,
	TldrawUiMenuGroup,
	TldrawUiMenuItem,
	atom,
	useEditor,
	useValue,
} from 'tldraw'
import { triggerSaveSelectionToIcons, validateAndPrepareSvg } from './data/iconLibrary'
import { exportVectorSvg } from './svgExport'
import { VECTOR_PATH_TYPE } from './vectorPath'

// Une icône = un dessin enregistré (tracés modifiables) + une miniature SVG
export interface SavedIcon {
	id: string
	name: string
	svg: string
	content: TLContent
}

const STORAGE_KEY = 'tldraw-perso-icons-v1'

function isSavedIcon(value: unknown): value is SavedIcon {
	const icon = value as SavedIcon
	return (
		!!icon &&
		typeof icon.id === 'string' &&
		typeof icon.name === 'string' &&
		typeof icon.svg === 'string' &&
		typeof icon.content === 'object' &&
		icon.content !== null
	)
}

function loadIcons(): SavedIcon[] {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
		return Array.isArray(parsed) ? parsed.filter(isSavedIcon) : []
	} catch {
		return []
	}
}

const icons = atom<SavedIcon[]>('icons', loadIcons())

// L'icône utilisée par l'outil Tampon
const stampIconId = atom<string | null>('stampIconId', null)

// Espacement entre deux tampons, en proportion de la taille de l'icône (1 = les icônes se touchent)
const stampSpacing = atom<number>('stampSpacing', 1)

// Distance (en px) entre deux tampons pour cette icône
export function getStampStep(icon: SavedIcon): number {
	const match = icon.svg.match(/<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/)
	const size = match ? Math.max(Number(match[1]), Number(match[2])) : 40
	return Math.max(2, size * stampSpacing.get())
}

export function getStampIcon(): SavedIcon | null {
	const id = stampIconId.get()
	return icons.get().find((icon) => icon.id === id) ?? null
}

// Enregistre dans le navigateur ; renvoie false si le stockage est plein ou indisponible
function saveIcons(list: SavedIcon[]): boolean {
	icons.set(list)
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
		return true
	} catch {
		return false
	}
}

export type SaveResult = 'saved' | 'full' | 'cancelled' | 'nothing'

// Enregistre la sélection comme icône (utilisé par le bouton du panneau et par le clic droit)
export function saveSelectionAsIcon(editor: Editor): SaveResult {
	const ids = editor.getSelectedShapeIds()
	const content = editor.getContentFromCurrentPage(ids)
	const svg = exportVectorSvg(editor, ids, { background: false })
	if (!content || !svg) return 'nothing'

	const list = icons.get()
	const defaultName = `Icône ${list.length + 1}`
	const name = window.prompt("Nom de l'icône :", defaultName)
	if (name === null) return 'cancelled'

	const ok = saveIcons([...list, { id: crypto.randomUUID(), name: name.trim() || defaultName, svg, content }])
	return ok ? 'saved' : 'full'
}

const FULL_MESSAGE = 'Stockage du navigateur plein : icône non sauvegardée durablement.'

// Vrai dès que la sélection contient au moins un tracé
function useCanSaveIcon(editor: Editor) {
	return useValue(
		'canSaveIcon',
		() => {
			const ids = editor.getShapeAndDescendantIds(editor.getSelectedShapeIds())
			for (const id of ids) {
				const shape = editor.getShape(id)
				if (shape && editor.isShapeOfType(shape, VECTOR_PATH_TYPE)) return true
			}
			return false
		},
		[editor]
	)
}

// Exporte n'importe quelle sélection (dessin, forme, SVG importé, groupe) en SVG transparent propre
export async function exportSelectionAsCleanSvg(
	editor: Editor
): Promise<{ ok: true; svg: string; viewBox: string } | { ok: false; error: string }> {
	const selectedIds = editor.getSelectedShapeIds()
	if (selectedIds.length === 0) {
		return {
			ok: false,
			error: 'Sélectionne d’abord un dessin, une forme ou un groupe à ajouter aux icônes.',
		}
	}

	const scopeIds = editor.getShapeAndDescendantIds(selectedIds)
	let hasVectorLeaf = false
	let hasNonVectorLeaf = false
	for (const id of scopeIds) {
		const shape: TLShape | undefined = editor.getShape(id)
		if (!shape || shape.type === 'group') continue
		if (shape.type === VECTOR_PATH_TYPE) {
			hasVectorLeaf = true
		} else {
			hasNonVectorLeaf = true
			break
		}
	}

	let rawSvg = ''
	try {
		if (hasVectorLeaf && !hasNonVectorLeaf) {
			rawSvg = exportVectorSvg(editor, selectedIds, { background: false }) ?? ''
		}
		if (!rawSvg) {
			const result = await editor.getSvgString(selectedIds, { background: false })
			rawSvg = result?.svg ?? ''
		}
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err)
		return {
			ok: false,
			error: `Impossible d'exporter la sélection en SVG : ${detail}`,
		}
	}

	if (!rawSvg.trim()) {
		return {
			ok: false,
			error: 'La sélection ne produit aucun SVG exploitable.',
		}
	}

	return validateAndPrepareSvg(rawSvg)
}

// Menu du clic droit : « Ajouter aux icônes » (toute sélection) + « Enregistrer comme tampon » (tracés vectoriels)
export function IconContextMenu(props: TLUiContextMenuProps) {
	const editor = useEditor()
	const hasSelection = useValue('hasSelection', () => editor.getSelectedShapeIds().length > 0, [editor])
	const canSaveStamp = useCanSaveIcon(editor)
	const hasShapes = useValue('hasShapes', () => editor.getCurrentPageShapeIds().size > 0, [editor])

	return (
		<DefaultContextMenu {...props}>
			{hasSelection && (
				<TldrawUiMenuGroup id="save-icon-group">
					<TldrawUiMenuItem
						id="add-to-icons"
						label="Ajouter aux icônes"
						onSelect={() => {
							triggerSaveSelectionToIcons()
						}}
					/>
					{canSaveStamp && (
						<TldrawUiMenuItem
							id="save-stamp"
							label="Enregistrer comme tampon"
							onSelect={() => {
								if (saveSelectionAsIcon(editor) === 'full') window.alert(FULL_MESSAGE)
							}}
						/>
					)}
				</TldrawUiMenuGroup>
			)}
			<TldrawUiMenuGroup id="modify">
				<EditMenuSubmenu />
				<ArrangeMenuSubmenu />
				<ReorderMenuSubmenu />
			</TldrawUiMenuGroup>
			<ClipboardMenuGroup />
			{hasShapes && (
				<TldrawUiMenuGroup id="conversions">
					<ExportAsMenuGroup />
					<CopyAsMenuGroup />
				</TldrawUiMenuGroup>
			)}
			<TldrawUiMenuGroup id="select-all">
				<SelectAllMenuItem />
			</TldrawUiMenuGroup>
		</DefaultContextMenu>
	)
}

const buttonStyle: CSSProperties = {
	padding: '6px 0',
	borderRadius: 8,
	border: '1px solid rgba(128, 128, 128, 0.4)',
	background: 'transparent',
	color: 'inherit',
	cursor: 'pointer',
}

export function IconLibrary() {
	const editor = useEditor()
	const list = useValue('icons', () => icons.get(), [])
	const [message, setMessage] = useState('')

	const canSave = useCanSaveIcon(editor)
	const toolId = useValue('currentToolId', () => editor.getCurrentToolId(), [editor])
	const stampId = useValue('stampIconId', () => stampIconId.get(), [])
	const stampMode = toolId === 'stamp'
	const spacing = useValue('stampSpacing', () => stampSpacing.get(), [])

	const saveSelection = () => {
		const result = saveSelectionAsIcon(editor)
		if (result !== 'cancelled' && result !== 'nothing') setMessage(result === 'full' ? FULL_MESSAGE : '')
	}

	const insert = (icon: SavedIcon) => {
		editor.markHistoryStoppingPoint('insert-icon')
		editor.putContentOntoCurrentPage(icon.content, {
			point: editor.getViewportPageBounds().center,
			select: true,
		})
	}

	const remove = (icon: SavedIcon) => {
		if (window.confirm(`Supprimer l'icône « ${icon.name} » ?`)) {
			if (stampIconId.get() === icon.id) stampIconId.set(null)
			saveIcons(list.filter((i) => i.id !== icon.id))
		}
	}

	return (
		<>
			<div style={{ borderTop: '1px solid rgba(128, 128, 128, 0.3)' }} />
			<button style={{ ...buttonStyle, opacity: canSave ? 1 : 0.4 }} disabled={!canSave} onClick={saveSelection}>
				Enregistrer comme icône
			</button>

			{stampMode && (
				<>
					<div style={{ fontSize: 12, opacity: 0.8 }}>
						{stampId
							? 'Clique pour poser un tampon, ou glisse pour en poser en continu.'
							: 'Choisis une icône ci-dessous, puis clique ou glisse sur le canvas.'}
					</div>
					<label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
						<span style={{ width: 62 }}>Espacement</span>
						<input
							type="range"
							min={0.2}
							max={3}
							step={0.05}
							value={spacing}
							onChange={(e) => stampSpacing.set(Number(e.target.value))}
							style={{ flex: 1, minWidth: 0 }}
						/>
						<span style={{ width: 40, textAlign: 'right' }}>{Math.round(spacing * 100)} %</span>
					</label>
				</>
			)}

			{list.length === 0 ? (
				<div style={{ opacity: 0.6, fontSize: 12 }}>
					Dessine, sélectionne ton dessin, puis enregistre-le : il apparaîtra ici.
				</div>
			) : (
				<div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
					{list.map((icon) => (
						<div key={icon.id} style={{ position: 'relative' }}>
							<button
								title={stampMode ? `${icon.name} (cliquer pour en faire le tampon)` : `${icon.name} (cliquer pour l'ajouter)`}
								onClick={() => (stampMode ? stampIconId.set(icon.id) : insert(icon))}
								style={{
									...buttonStyle,
									width: '100%',
									aspectRatio: '1',
									padding: 4,
									background: 'rgba(128, 128, 128, 0.12)',
									border:
										stampMode && stampId === icon.id
											? '2px solid #2f80ed'
											: '1px solid rgba(128, 128, 128, 0.4)',
								}}
							>
								<img
									alt={icon.name}
									src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(icon.svg)}
									style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
								/>
							</button>
							<button
								title="Supprimer"
								aria-label={`Supprimer ${icon.name}`}
								onClick={() => remove(icon)}
								style={{
									position: 'absolute',
									top: -5,
									right: -5,
									width: 16,
									height: 16,
									padding: 0,
									lineHeight: '14px',
									fontSize: 12,
									borderRadius: '50%',
									border: '1px solid rgba(128, 128, 128, 0.5)',
									background: 'var(--tl-color-panel, #fff)',
									color: 'inherit',
									cursor: 'pointer',
								}}
							>
								×
							</button>
						</div>
					))}
				</div>
			)}

			{message && <div style={{ color: '#d33', fontSize: 12 }}>{message}</div>}
		</>
	)
}