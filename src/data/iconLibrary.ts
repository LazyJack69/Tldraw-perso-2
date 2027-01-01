import { atom } from 'tldraw'
import { ensureSvgXmlns } from '../svgRecolor'

export interface LibraryIcon {
	id: string
	label: string
	viewBox: string
	svg: string
	isCustom?: boolean
}

export const CUSTOM_ICONS_STORAGE_KEY = 'tldraw-perso-custom-icons'

/**
 * Built-in static SVG icon library.
 * Bundled directly by Vite into JS so packaged Electron portable builds (`asar: true` / `file://`)
 * never depend on external file paths or runtime disk reads.
 * User-added icons are persisted separately in `localStorage` under `CUSTOM_ICONS_STORAGE_KEY`
 * and merged with this seed list at runtime.
 */
export const ICON_LIBRARY: LibraryIcon[] = [
	{
		id: 'badge-star',
		label: 'Étoile & cercle',
		viewBox: '0 0 100 100',
		svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
	<circle cx="50" cy="50" r="42" fill="#E7F5FF" stroke="#1971C2" stroke-width="4" />
	<path d="M50 20 L58.8 39.2 L79.8 41.6 L64.1 55.9 L68.4 76.7 L50 66.2 L31.6 76.7 L35.9 55.9 L20.2 41.6 L41.2 39.2 Z" fill="#FFD43B" stroke="#E67700" stroke-width="3" stroke-linejoin="round" />
</svg>`,
	},
	{
		id: 'infinity-dot',
		label: 'Infini & point',
		viewBox: '0 0 120 80',
		svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">
	<path d="M35 22 C18 22 10 32 10 42 C10 52 18 62 35 62 C50 62 56 50 60 42 C64 34 70 22 85 22 C102 22 110 32 110 42 C110 52 102 62 85 62 C70 62 64 50 60 42 C56 34 50 22 35 22 Z" fill="none" stroke="#1D1D1D" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
	<circle cx="60" cy="14" r="6" fill="#E03131" stroke="none" />
</svg>`,
	},
]

function isValidStoredIcon(value: unknown): value is {
	id: string
	label: string
	viewBox: string
	svg: string
} {
	if (!value || typeof value !== 'object') return false
	const item = value as Record<string, unknown>
	return (
		typeof item.id === 'string' &&
		item.id.trim().length > 0 &&
		typeof item.label === 'string' &&
		item.label.trim().length > 0 &&
		typeof item.viewBox === 'string' &&
		item.viewBox.trim().length > 0 &&
		typeof item.svg === 'string' &&
		item.svg.trim().length > 0
	)
}

export function loadCustomIcons(): LibraryIcon[] {
	try {
		const raw = localStorage.getItem(CUSTOM_ICONS_STORAGE_KEY)
		if (!raw) return []
		const parsed: unknown = JSON.parse(raw)
		if (!Array.isArray(parsed)) return []
		return parsed.filter(isValidStoredIcon).map((icon) => ({
			id: icon.id,
			label: icon.label,
			viewBox: icon.viewBox,
			svg: icon.svg,
			isCustom: true,
		}))
	} catch {
		return []
	}
}

export const customIconsAtom = atom<LibraryIcon[]>('customLibraryIcons', loadCustomIcons())

export function getAllLibraryIcons(customIcons: LibraryIcon[] = customIconsAtom.get()): LibraryIcon[] {
	return [
		...ICON_LIBRARY.map((icon) => ({ ...icon, isCustom: false })),
		...customIcons.map((icon) => ({ ...icon, isCustom: true })),
	]
}

export function getNextCustomIconLabel(customIcons: LibraryIcon[] = customIconsAtom.get()): string {
	return `Icône ${customIcons.length + 1}`
}

function createCustomIconId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `custom-${crypto.randomUUID()}`
	}
	return `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function validateAndPrepareSvg(
	rawSvg: string
): { ok: true; svg: string; viewBox: string } | { ok: false; error: string } {
	const trimmed = rawSvg.trim()
	if (!trimmed) {
		return { ok: false, error: "Le SVG exporté est vide : impossible d'enregistrer cette icône." }
	}

	const normalized = ensureSvgXmlns(trimmed)
	const parsed = new DOMParser().parseFromString(normalized, 'image/svg+xml')
	const root = parsed.documentElement
	if (!root || parsed.querySelector('parsererror') || root.tagName.toLowerCase() !== 'svg') {
		return { ok: false, error: "Le SVG généré n'est pas valide." }
	}

	// Remove script tags and inline event handlers before persisting
	root.querySelectorAll('script').forEach((el) => el.remove())
	const allEls = [root, ...Array.from(root.querySelectorAll('*'))]
	for (const el of allEls) {
		for (const attr of Array.from(el.attributes)) {
			if (attr.name.toLowerCase().startsWith('on')) {
				el.removeAttribute(attr.name)
			}
		}
	}

	let viewBox = (root.getAttribute('viewBox') ?? '').trim()
	if (!viewBox) {
		const rawW = (root.getAttribute('width') ?? '').trim()
		const rawH = (root.getAttribute('height') ?? '').trim()
		const w = rawW && !rawW.endsWith('%') ? parseFloat(rawW) : NaN
		const h = rawH && !rawH.endsWith('%') ? parseFloat(rawH) : NaN
		if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
			viewBox = `0 0 ${w} ${h}`
		} else {
			viewBox = '0 0 200 200'
		}
		root.setAttribute('viewBox', viewBox)
	}

	const serialized = new XMLSerializer().serializeToString(root)
	if (!serialized.trim()) {
		return { ok: false, error: "Le SVG exporté est vide : impossible d'enregistrer cette icône." }
	}

	return { ok: true, svg: serialized, viewBox }
}

function persistCustomIcons(list: LibraryIcon[]): { ok: true } | { ok: false; error: string } {
	const storable = list.map(({ id, label, viewBox, svg }) => ({ id, label, viewBox, svg }))
	try {
		localStorage.setItem(CUSTOM_ICONS_STORAGE_KEY, JSON.stringify(storable))
		customIconsAtom.set(list.map((icon) => ({ ...icon, isCustom: true })))
		return { ok: true }
	} catch (err) {
		const isQuota =
			err instanceof DOMException &&
			(err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
		return {
			ok: false,
			error: isQuota
				? 'Stockage local plein : supprime des icônes personnalisées ou simplifie le dessin.'
				: "Impossible d'enregistrer dans le stockage local (localStorage indisponible).",
		}
	}
}

export function addCustomIcon(input: {
	label: string
	viewBox: string
	svg: string
}): { ok: true; icon: LibraryIcon } | { ok: false; error: string } {
	const prepared = validateAndPrepareSvg(input.svg)
	if (!prepared.ok) {
		return prepared
	}

	const current = customIconsAtom.get()
	const label = input.label.trim() || getNextCustomIconLabel(current)
	const icon: LibraryIcon = {
		id: createCustomIconId(),
		label,
		viewBox: input.viewBox.trim() || prepared.viewBox,
		svg: prepared.svg,
		isCustom: true,
	}

	const persisted = persistCustomIcons([...current, icon])
	if (!persisted.ok) {
		return persisted
	}

	return { ok: true, icon }
}

export function deleteCustomIcon(id: string): { ok: true } | { ok: false; error: string } {
	const current = customIconsAtom.get()
	const next = current.filter((icon) => icon.id !== id)
	if (next.length === current.length) {
		return { ok: false, error: 'Icône introuvable.' }
	}
	return persistCustomIcons(next)
}

// Lightweight callback registry so ContextMenu can trigger the React SaveIconModal in App.tsx
let saveSelectionHandler: (() => void) | null = null

export function registerSaveSelectionToIconsHandler(handler: (() => void) | null) {
	saveSelectionHandler = handler
}

export function triggerSaveSelectionToIcons(): boolean {
	if (!saveSelectionHandler) return false
	saveSelectionHandler()
	return true
}
