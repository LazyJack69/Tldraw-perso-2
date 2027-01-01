import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	DefaultColorStyle,
	DefaultMainMenu,
	defaultHandleExternalSvgTextContent,
	defaultHandleExternalTextContent,
	EditSubmenu,
	type Editor,
	exportAs,
	ExportFileContentSubMenu,
	ExtrasGroup,
	getSnapshot,
	KeyboardShortcutsMenuItem,
	LanguageMenu,
	parseTldrawJsonFile,
	type TLClipboardPasteRawInfo,
	type TLComponents,
	type TLEditorSnapshot,
	type TLShape,
	type TLShapeId,
	type TLUiOverrides,
	Tldraw,
	TldrawUiMenuCheckboxItem,
	TldrawUiMenuGroup,
	TldrawUiMenuItem,
	TldrawUiMenuSubmenu,
	ToggleDebugModeItem,
	ToggleDynamicSizeModeItem,
	ToggleEdgeScrollingItem,
	ToggleFocusModeItem,
	ToggleGridItem,
	TogglePasteAtCursorItem,
	ToggleSnapModeItem,
	ToggleToolLockItem,
	ToggleWrapModeItem,
	useEditor,
	useValue,
	ViewSubmenu,
} from 'tldraw'
import { heicTo, isHeic } from 'heic-to'
import { ArrowTool, ClassicBrushTool, HighlighterTool, QuillTool, StabiloTool, StampTool } from './brushTools'
import { CustomPageMenu } from './CustomPageMenu'
import { CustomStylePanel } from './CustomStylePanel'
import { CustomToolbar } from './CustomToolbar'
import { IconContextMenu, exportSelectionAsCleanSvg } from './iconLibrary'
import { IconLibraryModal, SaveIconModal } from './IconLibraryModal'
import { PaintBucketTool } from './paintBucket'
import { type PendingSvgImport, SvgImportModal } from './SvgImportModal'
import { TestModeConsole } from './TestModeConsole'
import {
	type LibraryIcon,
	addCustomIcon,
	customIconsAtom,
	deleteCustomIcon,
	getAllLibraryIcons,
	getNextCustomIconLabel,
	registerSaveSelectionToIconsHandler,
} from './data/iconLibrary'
import { isTestModeFlagActive, logDiagnostic } from './debugLogger'
import { exportVectorSvg } from './svgExport'
import { importSvgText, isSvgMarkup } from './svgImport'
import { createEditableSvgImageShape, ensureSvgXmlns } from './svgRecolor'
import { PenTool, VECTOR_PATH_TYPE, VectorPathShapeUtil, penStyle } from './vectorPath'

// Définis en dehors du composant pour ne pas être recréés à chaque affichage
const shapeUtils = [VectorPathShapeUtil]
const tools = [
	PenTool,
	StabiloTool,
	HighlighterTool,
	ClassicBrushTool,
	QuillTool,
	ArrowTool,
	StampTool,
	PaintBucketTool,
]

const AUTOSAVE_STORAGE_KEY = 'tldraw_perso_autosave_state'
const SAVED_FILE_STORAGE_PREFIX = 'tldraw_perso_saved_file:'
const WINDOW_QUERY_PARAM = 'window'

function getCurrentWindowSessionId(): string {
	if (typeof window === 'undefined') return 'default'
	try {
		const raw = new URLSearchParams(window.location.search).get(WINDOW_QUERY_PARAM)?.trim()
		if (raw && /^[a-zA-Z0-9_-]{1,64}$/.test(raw)) return raw
	} catch {
		// ignore URL parsing errors
	}
	return 'default'
}

function createWindowSessionId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `w-${crypto.randomUUID().slice(0, 8)}`
	}
	return `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function getAutosaveKey(sessionId: string): string {
	return sessionId === 'default' ? AUTOSAVE_STORAGE_KEY : `${AUTOSAVE_STORAGE_KEY}:${sessionId}`
}

function getSavedFileKeyPrefix(sessionId: string): string {
	return sessionId === 'default'
		? SAVED_FILE_STORAGE_PREFIX
		: `${SAVED_FILE_STORAGE_PREFIX}${sessionId}:`
}

function buildNewWindowUrl(): string {
	const url = new URL(window.location.href)
	url.searchParams.set(WINDOW_QUERY_PARAM, createWindowSessionId())
	return url.toString()
}

interface BrowserWritableStream {
	write(data: string | Blob): Promise<void>
	close(): Promise<void>
}

interface BrowserFileHandle {
	name: string
	getFile(): Promise<File>
	createWritable(): Promise<BrowserWritableStream>
	queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
	requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
}

interface FilePickerAcceptType {
	description?: string
	accept: Record<string, string[]>
}

type FileSystemPickerWindow = Window & {
	showSaveFilePicker?: (options?: {
		suggestedName?: string
		types?: FilePickerAcceptType[]
	}) => Promise<BrowserFileHandle>
	showOpenFilePicker?: (options?: {
		multiple?: boolean
		types?: FilePickerAcceptType[]
	}) => Promise<BrowserFileHandle[]>
}

const TLDR_FILE_TYPES: FilePickerAcceptType[] = [
	{
		description: 'Tldraw Document',
		accept: {
			'application/vnd.tldraw+json': ['.tldr'],
			'application/json': ['.tldr', '.json'],
		},
	},
]

function ensureTldrExtension(filename: string): string {
	const trimmed = filename.trim() || 'dessin'
	return /\.tldr$/i.test(trimmed) ? trimmed : `${trimmed}.tldr`
}

function downloadTldrFile(filename: string, content: string) {
	const blob = new Blob([content], { type: 'application/vnd.tldraw+json' })
	const url = URL.createObjectURL(blob)
	const link = document.createElement('a')
	link.href = url
	link.download = ensureTldrExtension(filename)
	document.body.appendChild(link)
	link.click()
	link.remove()
	URL.revokeObjectURL(url)
}

async function writeToFileHandle(handle: BrowserFileHandle, content: string) {
	if (typeof handle.queryPermission === 'function') {
		let permission = await handle.queryPermission({ mode: 'readwrite' })
		if (permission !== 'granted' && typeof handle.requestPermission === 'function') {
			permission = await handle.requestPermission({ mode: 'readwrite' })
		}
		if (permission !== 'granted') {
			throw new Error('Write permission denied')
		}
	}
	const writable = await handle.createWritable()
	await writable.write(content)
	await writable.close()
}

const isSvg = (file: File) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)

// Convertit un fichier HEIC en JPG, laisse les autres fichiers tels quels
async function toSupportedFile(file: File): Promise<File> {
	if (await isHeic(file)) {
		const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 })
		return new File([jpeg], file.name.replace(/\.hei[cf]$/i, '.jpg'), {
			type: 'image/jpeg',
		})
	}
	return file
}

function downloadText(filename: string, text: string) {
	const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
	const link = document.createElement('a')
	link.href = url
	link.download = filename
	document.body.appendChild(link)
	link.click()
	link.remove()
	URL.revokeObjectURL(url)
}

function copyTextWithExecCommand(text: string): boolean {
	if (typeof document === 'undefined' || !document.body) return false
	const activeElement = document.activeElement as HTMLElement | null
	const textarea = document.createElement('textarea')
	textarea.value = text
	textarea.setAttribute('readonly', '')
	textarea.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;'
	document.body.appendChild(textarea)
	textarea.focus()
	textarea.select()
	textarea.setSelectionRange(0, text.length)
	let copied = false
	try {
		copied = document.execCommand('copy')
	} catch {
		copied = false
	} finally {
		textarea.remove()
		if (activeElement && typeof activeElement.focus === 'function') {
			try {
				activeElement.focus({ preventScroll: true })
			} catch {
				// ignore focus restore failures
			}
		}
	}
	return copied
}

async function writeTextToClipboard(textOrPromise: string | Promise<string>): Promise<{ ok: boolean; text: string }> {
	const electronApi = typeof window !== 'undefined' ? window.electronAPI : undefined

	if (typeof textOrPromise === 'string') {
		if (!textOrPromise) return { ok: false, text: '' }
		if (electronApi?.writeClipboardText) {
			try {
				const ok = await electronApi.writeClipboardText(textOrPromise)
				if (ok) return { ok: true, text: textOrPromise }
			} catch {
				// Repli sur navigator.clipboard / execCommand
			}
		}
		if (navigator.clipboard?.writeText) {
			try {
				await navigator.clipboard.writeText(textOrPromise)
				return { ok: true, text: textOrPromise }
			} catch {
				// Repli via execCommand ci-dessous
			}
		}
		return { ok: copyTextWithExecCommand(textOrPromise), text: textOrPromise }
	}

	if (electronApi?.writeClipboardText) {
		const text = await textOrPromise
		if (!text) return { ok: false, text: '' }
		try {
			const ok = await electronApi.writeClipboardText(text)
			if (ok) return { ok: true, text }
		} catch {
			// Repli sur navigator.clipboard / execCommand
		}
		if (navigator.clipboard?.writeText) {
			try {
				await navigator.clipboard.writeText(text)
				return { ok: true, text }
			} catch {
				// Repli via execCommand ci-dessous
			}
		}
		return { ok: copyTextWithExecCommand(text), text }
	}

	if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
		try {
			const item = new ClipboardItem({
				'text/plain': textOrPromise.then((text) => new Blob([text], { type: 'text/plain' })),
			})
			await navigator.clipboard.write([item])
			const text = await textOrPromise
			return { ok: text.length > 0, text }
		} catch {
			// Repli sur writeText / execCommand ci-dessous
		}
	}

	const text = await textOrPromise
	if (!text) return { ok: false, text: '' }

	if (navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text)
			return { ok: true, text }
		} catch {
			// Repli via execCommand ci-dessous
		}
	}

	return { ok: copyTextWithExecCommand(text), text }
}

function hasComplexSvgElements(svgText: string): boolean {
	const parsed = new DOMParser().parseFromString(ensureSvgXmlns(svgText), 'image/svg+xml')
	const root = parsed.documentElement
	if (!root || parsed.querySelector('parsererror') || root.tagName.toLowerCase() !== 'svg') {
		return false
	}
	return (
		root.querySelector(
			'text, image, use, foreignObject, foreignobject, switch, mask, clipPath, clippath, filter, linearGradient, radialGradient, pattern'
		) !== null
	)
}

async function pasteSvgText(
	editor: Editor,
	svgText: string,
	point?: { x: number; y: number },
	name?: string
) {
	const normalized = ensureSvgXmlns(svgText)
	const parsed = new DOMParser().parseFromString(normalized, 'image/svg+xml')
	const root = parsed.documentElement
	if (!parsed.querySelector('parsererror') && root?.tagName.toLowerCase() === 'svg') {
		if (!hasComplexSvgElements(normalized)) {
			try {
				const result = importSvgText(editor, normalized, { point })
				if (result.count > 0) return
			} catch {
				// Repli vers une forme image SVG recolorable
			}
		}
		if (createEditableSvgImageShape(editor, normalized, { point, name })) {
			return
		}
	}
	await defaultHandleExternalSvgTextContent(editor, { point, text: svgText })
}

function isEditorSnapshot(data: unknown): data is Partial<TLEditorSnapshot> {
	const doc = (data as { document?: unknown } | null)?.document as
		| { store?: unknown; schema?: unknown }
		| undefined
	return !!doc && typeof doc === 'object' && 'store' in doc && 'schema' in doc
}

function loadAutoSavedSnapshot(sessionId: string): TLEditorSnapshot | undefined {
	try {
		const raw = localStorage.getItem(getAutosaveKey(sessionId))
		if (!raw) return undefined
		const parsed = JSON.parse(raw)
		if (isEditorSnapshot(parsed)) {
			return parsed as TLEditorSnapshot
		}
	} catch (e) {
		console.warn('Impossible de charger la sauvegarde automatique depuis localStorage :', e)
	}
	return undefined
}

const COLOR_SCHEMES = [
	{ colorScheme: 'light' as const, label: 'theme.light' },
	{ colorScheme: 'dark' as const, label: 'theme.dark' },
	{ colorScheme: 'system' as const, label: 'theme.system' },
]

// Sous-menu Thème (Clair, Sombre, Système) avec coche de sélection active
function ThemeSubmenu() {
	const editor = useEditor()
	const currentColorScheme = useValue(
		'colorScheme',
		() =>
			editor.user.getUserPreferences().colorScheme ??
			(editor.user.getIsDarkMode() ? 'dark' : 'light'),
		[editor]
	)

	return (
		<TldrawUiMenuSubmenu id="preferences-theme" label="menu.theme">
			<TldrawUiMenuGroup id="theme-options">
				{COLOR_SCHEMES.map(({ colorScheme, label }) => (
					<TldrawUiMenuCheckboxItem
						id={`color-scheme-${colorScheme}`}
						key={colorScheme}
						label={label}
						checked={colorScheme === currentColorScheme}
						readonlyOk
						onSelect={() => {
							editor.user.updateUserPreferences({ colorScheme })
						}}
					/>
				))}
			</TldrawUiMenuGroup>
		</TldrawUiMenuSubmenu>
	)
}

// Groupe Préférences avec sous-menu Thème et bascule Mode test (Console)
function CustomPreferencesGroup(props: { testMode: boolean; onToggleTestMode(): void }) {
	const { testMode, onToggleTestMode } = props
	return (
		<TldrawUiMenuGroup id="preferences">
			<TldrawUiMenuSubmenu id="preferences" label="menu.preferences">
				<TldrawUiMenuGroup id="preferences-actions">
					<ToggleSnapModeItem />
					<ToggleToolLockItem />
					<ToggleGridItem />
					<ToggleWrapModeItem />
					<ToggleFocusModeItem />
					<ToggleEdgeScrollingItem />
					<ToggleDynamicSizeModeItem />
					<TogglePasteAtCursorItem />
					<ToggleDebugModeItem />
					<TldrawUiMenuCheckboxItem
						id="toggle-test-mode"
						label="menu.test-mode"
						kbd="ctrl+shift+d,cmd+shift+d"
						checked={testMode}
						readonlyOk
						onSelect={onToggleTestMode}
					/>
				</TldrawUiMenuGroup>
				<TldrawUiMenuGroup id="theme-group">
					<ThemeSubmenu />
				</TldrawUiMenuGroup>
			</TldrawUiMenuSubmenu>
			<LanguageMenu />
			<KeyboardShortcutsMenuItem />
		</TldrawUiMenuGroup>
	)
}

// Synchronise la couleur par défaut du tracé/stylo selon le mode clair ou sombre
function ThemeColorSync() {
	const editor = useEditor()
	const isDarkMode = useValue('isDarkMode', () => editor.user.getIsDarkMode(), [editor])
	const prevThemeRef = useRef<boolean | null>(null)

	useEffect(() => {
		const isDarkColor = (c: string) => {
			const u = c.trim().toUpperCase()
			return u === '#1D1D1D' || u === '#000000' || u === '#000' || u === '#111111' || u === '#222222' || u === '#333333'
		}
		const isLightColor = (c: string) => {
			const u = c.trim().toUpperCase()
			return u === '#FFFFFF' || u === '#FFF' || u === '#FAFAFA' || u === '#F5F5F5' || u === '#EEEEEE'
		}

		const current = penStyle.get()

		if (prevThemeRef.current === null) {
			prevThemeRef.current = isDarkMode
			if (isDarkMode) {
				// Initialisation en mode sombre : couleur par défaut au blanc
				if (isDarkColor(current.stroke)) {
					penStyle.set({
						...current,
						stroke: '#FFFFFF',
						fill: isDarkColor(current.fill) ? '#FFFFFF' : current.fill,
					})
				}
				editor.setStyleForNextShapes(DefaultColorStyle, 'white')
			} else {
				editor.setStyleForNextShapes(DefaultColorStyle, 'black')
			}
			return
		}

		if (prevThemeRef.current !== isDarkMode) {
			prevThemeRef.current = isDarkMode
			if (isDarkMode) {
				// Basculement en mode sombre -> couleur par défaut au blanc
				penStyle.set({
					...current,
					stroke: isDarkColor(current.stroke) ? '#FFFFFF' : current.stroke,
					fill: isDarkColor(current.fill) ? '#FFFFFF' : current.fill,
				})
				editor.setStyleForNextShapes(DefaultColorStyle, 'white')
			} else {
				// Basculement en mode clair -> couleur par défaut au noir
				penStyle.set({
					...current,
					stroke: isLightColor(current.stroke) ? '#000000' : current.stroke,
					fill: isLightColor(current.fill) ? '#000000' : current.fill,
				})
				editor.setStyleForNextShapes(DefaultColorStyle, 'black')
			}
		}
	}, [isDarkMode, editor])

	return null
}

function App() {
	const editorRef = useRef<Editor | null>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const tldrInputRef = useRef<HTMLInputElement>(null)
	const fileHandleRef = useRef<BrowserFileHandle | null>(null)
	const activeFilePathRef = useRef<string | null>(null)
	const savedFileNameRef = useRef<string | null>(null)
	const hasSavedFileRef = useRef(false)
	const isSavingRef = useRef(false)
	const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const lastCopiedSvgRef = useRef<string | null>(null)
	const clipboardWriteFailedRef = useRef(false)

	const rootContainerRef = useRef<HTMLDivElement>(null)
	const [notice, setNotice] = useState('')
	const [savedFileName, setSavedFileName] = useState<string | null>(null)
	const [savedFeedback, setSavedFeedback] = useState(false)
	const [isSaveAsOpen, setIsSaveAsOpen] = useState(false)
	const [saveAsModalName, setSaveAsModalName] = useState('dessin')
	const [licenseBlocked, setLicenseBlocked] = useState(false)
	const [testMode, setTestMode] = useState<boolean>(() => isTestModeFlagActive())
	const [pendingSvgQueue, setPendingSvgQueue] = useState<PendingSvgImport[]>([])
	const svgQueueIdRef = useRef(1)
	const [iconLibraryOpen, setIconLibraryOpen] = useState(false)
	const [iconLibraryHasSelection, setIconLibraryHasSelection] = useState(false)
	const [saveIconDraft, setSaveIconDraft] = useState<{
		svg: string
		viewBox: string
		defaultLabel: string
		error?: string
	} | null>(null)
	const customLibraryIcons = useValue('customLibraryIcons', () => customIconsAtom.get(), [])
	const mergedLibraryIcons = useMemo(
		() => getAllLibraryIcons(customLibraryIcons),
		[customLibraryIcons]
	)
	const tldrawLicenseKey = (import.meta.env.VITE_TLDRAW_LICENSE_KEY as string | undefined)?.trim() || undefined

	const handleOpenIconLibrary = useCallback(() => {
		const editor = editorRef.current
		setIconLibraryHasSelection(Boolean(editor && editor.getSelectedShapeIds().length > 0))
		setIconLibraryOpen(true)
	}, [])

	const handleSelectLibraryIcon = useCallback((icon: LibraryIcon) => {
		const editor = editorRef.current
		if (!editor) {
			setNotice("Éditeur non prêt : impossible d'insérer l'icône.")
			return
		}
		const inserted = createEditableSvgImageShape(editor, icon.svg, {
			name: `${icon.id}.svg`,
			minDisplaySize: 120,
		})
		logDiagnostic('svg', inserted ? 'event' : 'warn', `Bibliothèque d'icônes : ${icon.id}`, {
			id: icon.id,
			label: icon.label,
			isCustom: Boolean(icon.isCustom),
			inserted,
		})
		if (inserted) {
			setIconLibraryOpen(false)
			setNotice(`Icône « ${icon.label} » insérée.`)
		} else {
			setNotice(`Impossible d'insérer l'icône « ${icon.label} ».`)
		}
	}, [])

	const handleDeleteCustomLibraryIcon = useCallback((icon: LibraryIcon) => {
		const res = deleteCustomIcon(icon.id)
		if (res.ok) {
			logDiagnostic('svg', 'event', `Icône personnalisée supprimée : ${icon.id}`, { label: icon.label })
			setNotice(`Icône « ${icon.label} » supprimée.`)
		} else {
			logDiagnostic('svg', 'error', `Échec suppression icône : ${icon.id}`, res.error)
			setNotice(res.error)
		}
	}, [])

	const handleRequestAddSelectionToIcons = useCallback(() => {
		const editor = editorRef.current
		if (!editor) {
			setNotice("Éditeur non prêt : impossible d'ajouter aux icônes.")
			return
		}
		void exportSelectionAsCleanSvg(editor).then((result) => {
			if (!result.ok) {
				logDiagnostic('svg', 'warn', 'Échec export « Ajouter aux icônes »', result.error)
				setNotice(result.error)
				return
			}
			setIconLibraryOpen(false)
			setSaveIconDraft({
				svg: result.svg,
				viewBox: result.viewBox,
				defaultLabel: getNextCustomIconLabel(),
			})
		})
	}, [])

	const handleConfirmSaveIcon = useCallback(
		(label: string) => {
			if (!saveIconDraft) return
			const saved = addCustomIcon({
				label,
				viewBox: saveIconDraft.viewBox,
				svg: saveIconDraft.svg,
			})
			if (!saved.ok) {
				logDiagnostic('svg', 'error', 'Échec sauvegarde icône personnalisée', saved.error)
				setSaveIconDraft((prev) => (prev ? { ...prev, error: saved.error } : null))
				setNotice(saved.error)
				return
			}
			logDiagnostic('svg', 'event', `Icône ajoutée : ${saved.icon.label}`, {
				id: saved.icon.id,
				viewBox: saved.icon.viewBox,
			})
			setSaveIconDraft(null)
			setNotice(`Icône « ${saved.icon.label} » ajoutée à la bibliothèque !`)
		},
		[saveIconDraft]
	)

	useEffect(() => {
		registerSaveSelectionToIconsHandler(handleRequestAddSelectionToIcons)
		return () => registerSaveSelectionToIconsHandler(null)
	}, [handleRequestAddSelectionToIcons])

	const enqueueSvgImport = useCallback(
		(entry: Omit<PendingSvgImport, 'id'>) => {
			const id = `svg-${svgQueueIdRef.current++}`
			setPendingSvgQueue((prev) => [...prev, { ...entry, id }])
			logDiagnostic(
				'svg',
				'event',
				`Import SVG en attente (${entry.source}) : ${entry.name}`,
				`${entry.rawSvg.length} chars`
			)
		},
		[]
	)
	const enqueueSvgImportRef = useRef(enqueueSvgImport)
	enqueueSvgImportRef.current = enqueueSvgImport

	const toggleTestMode = useCallback(() => {
		setTestMode((prev) => {
			const next = !prev
			logDiagnostic('system', 'event', next ? 'Mode test activé' : 'Mode test désactivé')
			return next
		})
	}, [])

	const handleConfirmSvgImport = useCallback(
		async (item: PendingSvgImport, svgText: string, mode: 'cleaned' | 'raw') => {
			setPendingSvgQueue((prev) => prev.filter((q) => q.id !== item.id))
			const editor = editorRef.current
			if (!editor) return
			const normalized = ensureSvgXmlns(svgText)
			const modeLabel = mode === 'cleaned' ? 'nettoyé' : 'original'
			try {
				const parsed = new DOMParser().parseFromString(normalized, 'image/svg+xml')
				const root = parsed.documentElement
				const valid = !parsed.querySelector('parsererror') && root?.tagName.toLowerCase() === 'svg'
				if (valid) {
					if (!hasComplexSvgElements(normalized) && item.source !== 'file') {
						try {
							const result = importSvgText(editor, normalized, { point: item.point })
							if (result.count > 0) {
								logDiagnostic('svg', 'info', `SVG importé (${modeLabel}, vectoriel) : ${item.name}`, `${result.count} tracé(s)`)
								setNotice(`${item.name} (${modeLabel}) : ${result.count} tracé(s) importé(s)`)
								return
							}
						} catch {
							// Repli vers une forme image SVG recolorable
						}
					}
					if (item.source === 'file' && !hasComplexSvgElements(normalized)) {
						try {
							const result = importSvgText(editor, normalized, { point: item.point })
							if (result.count > 0) {
								let message = `${item.name} (${modeLabel}) : ${result.count} tracé(s) importé(s)`
								if (result.ignored.length > 0) message += ` (ignoré : ${result.ignored.join(', ')})`
								logDiagnostic('svg', 'info', message)
								setNotice(message)
								return
							}
						} catch {
							// Repli vers une forme image SVG recolorable
						}
					}
					if (createEditableSvgImageShape(editor, normalized, { point: item.point, name: item.name })) {
						logDiagnostic('svg', 'info', `SVG importé (${modeLabel}, modifiable) : ${item.name}`)
						setNotice(`${item.name} (${modeLabel}) : importé comme SVG modifiable`)
						return
					}
				}
				await pasteSvgText(editor, normalized, item.point, item.name)
				logDiagnostic('svg', 'warn', `SVG importé via repli tldraw (${modeLabel}) : ${item.name}`)
			} catch (err) {
				logDiagnostic('svg', 'error', `Échec import SVG (${item.name})`, err)
				setNotice(`${item.name} : import impossible`)
			}
		},
		[]
	)

	const handleCancelSvgImport = useCallback((item: PendingSvgImport) => {
		setPendingSvgQueue((prev) => prev.filter((q) => q.id !== item.id))
		logDiagnostic('svg', 'info', `Import SVG annulé : ${item.name}`)
	}, [])

	const handleCopyLogs = useCallback((text: string) => {
		void writeTextToClipboard(text).then(({ ok }) => {
			setNotice(ok ? 'Logs copiés dans le presse-papier.' : 'Impossible de copier les logs.')
		})
	}, [])

	// Identifiant unique de session pour isoler chaque fenêtre (autosave, fichier actif, localStorage)
	const [windowSessionId] = useState<string>(() => getCurrentWindowSessionId())
	const autosaveKey = useMemo(() => getAutosaveKey(windowSessionId), [windowSessionId])
	const savedFilePrefix = useMemo(() => getSavedFileKeyPrefix(windowSessionId), [windowSessionId])

	// Restauration automatique au démarrage depuis le cache local isolé de cette fenêtre
	const [initialSnapshot] = useState<TLEditorSnapshot | undefined>(() =>
		loadAutoSavedSnapshot(windowSessionId)
	)

	// Met à jour le titre de l'onglet/fenêtre pour distinguer les fichiers ouverts côte à côte
	useEffect(() => {
		if (savedFileName) {
			document.title = `${savedFileName} — Tldraw Perso`
		} else if (windowSessionId !== 'default') {
			document.title = 'New Window — Tldraw Perso'
		} else {
			document.title = 'Tldraw Perso'
		}
	}, [savedFileName, windowSessionId])

	// Le message d'information disparaît tout seul
	useEffect(() => {
		if (!notice) return
		const timer = setTimeout(() => setNotice(''), 7000)
		return () => clearTimeout(timer)
	}, [notice])

	useEffect(() => {
		return () => {
			if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
		}
	}, [])

	// Détecte le masquage silencieux de l'éditeur par tldraw (tl-license-expired après 5 s en production sans clé valide)
	useEffect(() => {
		const container = rootContainerRef.current
		if (!container) return

		const checkGate = () => {
			const gated = container.querySelector('[data-testid="tl-license-expired"]') !== null
			setLicenseBlocked(gated)
		}
		checkGate()

		const observer = new MutationObserver(checkGate)
		observer.observe(container, { childList: true, subtree: true })
		return () => observer.disconnect()
	}, [])

	const triggerSavedFeedback = useCallback(() => {
		setNotice('')
		setSavedFeedback(true)
		if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
		savedTimerRef.current = setTimeout(() => {
			setSavedFeedback(false)
		}, 2500)
	}, [])

	const persistSavedSnapshot = useCallback(
		(json: string, fileName?: string | null) => {
			try {
				localStorage.setItem(autosaveKey, json)
				if (fileName) {
					localStorage.setItem(`${savedFilePrefix}${fileName}`, json)
				}
			} catch (e) {
				console.warn('Erreur de sauvegarde locale :', e)
			}
		},
		[autosaveKey, savedFilePrefix]
	)

	// Copie en SVG dans le presse-papier (sans jamais télécharger de fichier)
	const handleCopySvg = useCallback(() => {
		const editor = editorRef.current
		if (!editor) return
		const selected = editor.getSelectedShapeIds()
		const targetIds = selected.length > 0 ? selected : Array.from(editor.getCurrentPageShapeIds().values())
		if (targetIds.length === 0) {
			setNotice('Aucun tracé à copier.')
			return
		}

		const hasTransparentBg = !editor.getInstanceState().exportBackground
		const scopeIds = editor.getShapeAndDescendantIds(targetIds)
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

		const syncSvg =
			hasVectorLeaf && !hasNonVectorLeaf
				? exportVectorSvg(editor, targetIds, { background: !hasTransparentBg })
				: null

		const svgSource: string | Promise<string> =
			syncSvg ??
			editor
				.getSvgString(targetIds, { background: !hasTransparentBg })
				.then((result) => result?.svg ?? '')

		void writeTextToClipboard(svgSource)
			.then(
				({ ok, text }) => {
					if (!text) {
						setNotice('Aucun tracé à copier.')
						return
					}
					if (ok) {
						clipboardWriteFailedRef.current = false
						lastCopiedSvgRef.current = null
						logDiagnostic('clipboard', 'event', 'SVG copié dans le presse-papier', `${text.length} chars`)
						setNotice('SVG copié dans le presse-papier !')
					} else {
						clipboardWriteFailedRef.current = true
						lastCopiedSvgRef.current = text
						logDiagnostic('clipboard', 'warn', 'Échec de copie SVG dans le presse-papier')
						setNotice('Impossible de copier le SVG.')
					}
				},
				(err) => {
					logDiagnostic('clipboard', 'error', 'Erreur presse-papier lors de la copie SVG', err)
					setNotice('Impossible de copier le SVG.')
				}
			)
			.finally(() => {
				editor.focus()
			})

		editor.focus()
	}, [])

	// Raccourci clavier Ctrl+Shift+C / Cmd+Shift+C pour "Copier en tant que SVG"
	useEffect(() => {
		function handleKeyDown(e: KeyboardEvent) {
			const target = e.target as HTMLElement | null
			if (
				target &&
				(target.tagName === 'INPUT' ||
					target.tagName === 'TEXTAREA' ||
					target.tagName === 'SELECT' ||
					target.isContentEditable)
			) {
				return
			}
			const isCtrlOrCmd = (e.ctrlKey || e.metaKey) && !e.altKey
			if (isCtrlOrCmd && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
				e.preventDefault()
				e.stopPropagation()
				handleCopySvg()
			}
		}
		window.addEventListener('keydown', handleKeyDown, { capture: true })
		return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
	}, [handleCopySvg])

	async function handleFiles(fileList: FileList | null) {
		const editor = editorRef.current
		if (!editor || !fileList) return
		const files = Array.from(fileList)
		const messages: string[] = []

		// Les SVG passent par l'inspecteur (Nettoyer et importer / Importer tel quel)
		for (const file of files.filter(isSvg)) {
			try {
				const rawSvg = await file.text()
				enqueueSvgImportRef.current({
					name: file.name,
					source: 'file',
					rawSvg,
				})
			} catch (error) {
				logDiagnostic('svg', 'error', `Lecture impossible : ${file.name}`, error)
				messages.push(`${file.name} : ${error instanceof Error ? error.message : 'import impossible'}`)
			}
		}

		// Les images (PNG, JPG, HEIC…) passent par tldraw
		const images = files.filter((f) => !isSvg(f))
		if (images.length > 0) {
			const converted = await Promise.all(images.map(toSupportedFile))
			editor.putExternalContent({
				type: 'files',
				files: converted,
				point: editor.getViewportPageBounds().center,
			})
		}

		if (messages.length > 0) setNotice(messages.join(' — '))
	}

	// « Nouveau » : vide le tableau actuel et réinitialise la référence du fichier actif
	const handleNew = useCallback(() => {
		const editor = editorRef.current
		if (!editor) return
		if (!window.confirm("Créer un nouveau tableau ? Le dessin actuel sera perdu si tu ne l'as pas enregistré.")) {
			return
		}
		editor.markHistoryStoppingPoint('new-document')
		const ids = editor.getCurrentPageShapeIds()
		if (ids.size > 0) editor.deleteShapes([...ids])
		editor.resetZoom()

		fileHandleRef.current = null
		activeFilePathRef.current = null
		savedFileNameRef.current = null
		hasSavedFileRef.current = false
		setSavedFileName(null)
		setSavedFeedback(false)

		try {
			localStorage.setItem(autosaveKey, JSON.stringify(editor.getSnapshot()))
		} catch (e) {
			console.warn('Erreur de sauvegarde locale :', e)
		}
		setNotice('Nouveau tableau créé.')
	}, [autosaveKey])

	// « New Window » : ouvre une fenêtre native Electron (ou un onglet navigateur) avec une session isolée
	const handleNewWindow = useCallback(() => {
		const electronApi = window.electronAPI
		if (electronApi?.openNewWindow) {
			const sid = createWindowSessionId()
			logDiagnostic('ipc', 'event', 'window:open-new', sid)
			void electronApi.openNewWindow(sid).catch((err) => {
				logDiagnostic('ipc', 'error', 'Échec window:open-new', err)
				setNotice("Impossible d'ouvrir une nouvelle fenêtre.")
			})
			return
		}
		const url = buildNewWindowUrl()
		const opened = window.open(url, '_blank', 'noopener,noreferrer')
		if (!opened) {
			setNotice("Ouverture bloquée par le navigateur : autorise les fenêtres pop-up pour ouvrir une nouvelle fenêtre.")
		}
	}, [])

	// Enregistrement unifié :
	// - Document déjà enregistré / ouvert -> écrase directement le fichier courant sans invite ni téléchargement
	// - Nouveau document jamais enregistré -> crée un nouveau fichier et conserve sa référence
	const saveDocument = useCallback(
		async (forceSaveAs = false) => {
			const editor = editorRef.current
			if (!editor || isSavingRef.current) return
			isSavingRef.current = true

			try {
				const json = JSON.stringify(editor.getSnapshot())
				const electronApi = window.electronAPI

				// 0. Mode Electron : dialogues natifs et écrasement direct via IPC sécurisé
				if (electronApi?.saveTldrFile) {
					const result = await electronApi.saveTldrFile({
						filePath: forceSaveAs ? null : activeFilePathRef.current,
						suggestedName: savedFileNameRef.current || 'dessin',
						content: json,
						forceSaveAs,
					})
					if (result.canceled) {
						logDiagnostic('ipc', 'info', 'file:save-tldr annulé')
						return
					}
					if (result.error) {
						logDiagnostic('ipc', 'error', 'Erreur file:save-tldr', result.error)
						throw new Error(result.error)
					}
					if (result.filePath && result.fileName) {
						activeFilePathRef.current = result.filePath
						fileHandleRef.current = null
						savedFileNameRef.current = result.fileName
						hasSavedFileRef.current = true
						setSavedFileName(result.fileName)
						persistSavedSnapshot(json, result.fileName)
						logDiagnostic('ipc', 'event', `file:save-tldr ok : ${result.fileName}`, result.filePath)
						triggerSavedFeedback()
					}
					return
				}

				const picker = (window as FileSystemPickerWindow).showSaveFilePicker

				// 1. Poignée File System Access existante -> écrasement direct sur disque sans dialogue
				if (!forceSaveAs && fileHandleRef.current) {
					try {
						const handle = fileHandleRef.current
						await writeToFileHandle(handle, json)
						persistSavedSnapshot(json, handle.name)
						triggerSavedFeedback()
						return
					} catch (err) {
						if (err instanceof DOMException && err.name === 'AbortError') {
							return
						}
						console.warn('Écriture directe impossible sur le handle existant :', err)
						fileHandleRef.current = null
					}
				}

				// 2. Fichier déjà enregistré/ouvert dans la session (mode repli sans FileSystemFileHandle)
				// -> sauvegarde directe dans la référence active sans re-télécharger ni demander de nom
				if (!forceSaveAs && hasSavedFileRef.current && savedFileNameRef.current) {
					persistSavedSnapshot(json, savedFileNameRef.current)
					triggerSavedFeedback()
					return
				}

				// 3. Premier enregistrement ou « Save As... » via File System Access API
				if (typeof picker === 'function') {
					try {
						const handle = await picker({
							suggestedName: ensureTldrExtension(savedFileNameRef.current || 'dessin'),
							types: TLDR_FILE_TYPES,
						})
						await writeToFileHandle(handle, json)
						fileHandleRef.current = handle
						savedFileNameRef.current = handle.name
						hasSavedFileRef.current = true
						setSavedFileName(handle.name)
						persistSavedSnapshot(json, handle.name)
						triggerSavedFeedback()
						return
					} catch (err) {
						if (err instanceof DOMException && err.name === 'AbortError') {
							return
						}
						// En iframe ou navigateur non compatible (SecurityError), on bascule sur le repli ci-dessous
					}
				}

				// 4. Repli si l'API File System Access est bloquée (iframe) ou indisponible
				if (forceSaveAs) {
					setSaveAsModalName((savedFileNameRef.current || 'dessin').replace(/\.tldr$/i, ''))
					setIsSaveAsOpen(true)
					return
				}

				const targetName = ensureTldrExtension(savedFileNameRef.current || 'dessin')
				downloadTldrFile(targetName, json)
				savedFileNameRef.current = targetName
				hasSavedFileRef.current = true
				setSavedFileName(targetName)
				persistSavedSnapshot(json, targetName)
				triggerSavedFeedback()
			} catch (error) {
				console.error("Erreur lors de l'enregistrement :", error)
				setNotice("Impossible d'enregistrer le fichier.")
			} finally {
				isSavingRef.current = false
			}
		},
		[persistSavedSnapshot, triggerSavedFeedback]
	)

	const handleSave = useCallback(() => {
		void saveDocument(false)
	}, [saveDocument])

	const handleSaveAs = useCallback(() => {
		void saveDocument(true)
	}, [saveDocument])

	const confirmFallbackSaveAs = useCallback(
		(rawName: string) => {
			const editor = editorRef.current
			if (!editor) return
			const targetName = ensureTldrExtension(rawName)
			const json = JSON.stringify(editor.getSnapshot())
			downloadTldrFile(targetName, json)
			fileHandleRef.current = null
			savedFileNameRef.current = targetName
			hasSavedFileRef.current = true
			setSavedFileName(targetName)
			persistSavedSnapshot(json, targetName)
			setIsSaveAsOpen(false)
			triggerSavedFeedback()
		},
		[persistSavedSnapshot, triggerSavedFeedback]
	)

	// Raccourcis clavier globaux :
	// - Ctrl+S / Cmd+S (et Ctrl+Shift+S / Cmd+Shift+S pour Enregistrer sous) scoped à la fenêtre active
	// - Alt+Shift+N pour « New Window » (sans entrer en conflit avec Ctrl+N du navigateur)
	useEffect(() => {
		function handleGlobalShortcuts(e: KeyboardEvent) {
			const isCtrlOrCmd = (e.ctrlKey || e.metaKey) && !e.altKey
			if (isCtrlOrCmd && e.key.toLowerCase() === 's') {
				e.preventDefault()
				e.stopPropagation()

				if (e.shiftKey) {
					handleSaveAs()
				} else {
					handleSave()
				}
				return
			}

			if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'd') {
				e.preventDefault()
				e.stopPropagation()
				toggleTestMode()
				return
			}

			if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n') {
				const target = e.target as HTMLElement | null
				if (
					target &&
					(target.tagName === 'INPUT' ||
						target.tagName === 'TEXTAREA' ||
						target.tagName === 'SELECT' ||
						target.isContentEditable)
				) {
					return
				}
				e.preventDefault()
				e.stopPropagation()
				handleNewWindow()
			}
		}

		window.addEventListener('keydown', handleGlobalShortcuts, { capture: true })
		return () => window.removeEventListener('keydown', handleGlobalShortcuts, { capture: true })
	}, [handleSave, handleSaveAs, handleNewWindow, toggleTestMode])

	// « Ouvrir » : charge un fichier .tldr en conservant son chemin Electron ou son FileSystemFileHandle
	const loadTldrFile = useCallback(
		async (
			file: File | null | undefined,
			handle: BrowserFileHandle | null = null,
			skipConfirm = false,
			electronFilePath: string | null = null
		) => {
			const editor = editorRef.current
			if (!editor || !file) return
			if (
				!skipConfirm &&
				editor.getCurrentPageShapeIds().size > 0 &&
				!window.confirm("Ouvrir ce fichier ? Le dessin actuel sera perdu si tu ne l'as pas enregistré.")
			) {
				return
			}
			try {
				const json = await file.text()
				const parsed: unknown = JSON.parse(json)

				if (isEditorSnapshot(parsed)) {
					editor.loadSnapshot(parsed)
					fileHandleRef.current = handle
					activeFilePathRef.current = electronFilePath
					savedFileNameRef.current = file.name
					hasSavedFileRef.current = true
					setSavedFileName(file.name)
					persistSavedSnapshot(JSON.stringify(editor.getSnapshot()), file.name)
					setNotice(`Fichier « ${file.name} » chargé.`)
					return
				}

				const result = parseTldrawJsonFile({ json, schema: editor.store.schema })
				if (!result.ok) {
					setNotice(`Impossible d'ouvrir « ${file.name} » : ce n'est pas un fichier .tldr valide.`)
					return
				}
				editor.loadSnapshot(getSnapshot(result.value))
				fileHandleRef.current = handle
				activeFilePathRef.current = electronFilePath
				savedFileNameRef.current = file.name
				hasSavedFileRef.current = true
				setSavedFileName(file.name)
				persistSavedSnapshot(JSON.stringify(editor.getSnapshot()), file.name)
				setNotice(`Fichier « ${file.name} » chargé.`)
			} catch {
				setNotice(`Impossible d'ouvrir « ${file.name} ».`)
			}
		},
		[persistSavedSnapshot]
	)

	const triggerOpenFile = useCallback(async () => {
		const editor = editorRef.current
		if (!editor) return

		const electronApi = window.electronAPI
		if (electronApi?.openTldrFile) {
			const result = await electronApi.openTldrFile()
			if (result.canceled) {
				logDiagnostic('ipc', 'info', 'file:open-tldr annulé')
				return
			}
			if (result.error || !result.content || !result.fileName) {
				logDiagnostic('ipc', 'error', 'Erreur file:open-tldr', result.error)
				setNotice(result.error ? `Impossible d'ouvrir le fichier : ${result.error}` : "Impossible d'ouvrir le fichier.")
				return
			}
			logDiagnostic('ipc', 'event', `file:open-tldr ok : ${result.fileName}`, result.filePath)
			const file = new File([result.content], result.fileName, {
				type: 'application/vnd.tldraw+json',
			})
			await loadTldrFile(file, null, false, result.filePath ?? null)
			return
		}

		const picker = (window as FileSystemPickerWindow).showOpenFilePicker
		if (typeof picker === 'function') {
			try {
				const [handle] = await picker({
					multiple: false,
					types: TLDR_FILE_TYPES,
				})
				if (!handle) return
				const file = await handle.getFile()
				await loadTldrFile(file, handle)
				return
			} catch (err) {
				if (err instanceof DOMException && err.name === 'AbortError') {
					return
				}
				// En iframe ou navigateur sans API File System Access -> repli sur input[type="file"]
			}
		}

		tldrInputRef.current?.click()
	}, [loadTldrFile])

	async function handleOpen(file: File | null | undefined) {
		await loadTldrFile(file, null)
	}

	const handleExportSvg = useCallback((ids?: TLShapeId[]) => {
		const editor = editorRef.current
		if (!editor) return
		const selected = ids && ids.length > 0 ? ids : editor.getSelectedShapeIds()
		const targetIds = selected.length > 0 ? selected : Array.from(editor.getCurrentPageShapeIds().values())
		if (targetIds.length === 0) {
			setNotice('Rien à exporter.')
			return
		}
		const hasTransparentBg = !editor.getInstanceState().exportBackground
		const svg = exportVectorSvg(editor, targetIds, { background: !hasTransparentBg })
		if (svg) {
			downloadText('dessin.svg', svg)
			setNotice('SVG exporté avec succès.')
		} else {
			exportAs(editor, targetIds, { format: 'svg', name: 'dessin', background: !hasTransparentBg })
			setNotice('SVG exporté avec succès.')
		}
	}, [])

	const handleExportPng = useCallback(async (ids?: TLShapeId[]) => {
		const editor = editorRef.current
		if (!editor) return
		const selected = ids && ids.length > 0 ? ids : editor.getSelectedShapeIds()
		const targetIds = selected.length > 0 ? selected : Array.from(editor.getCurrentPageShapeIds().values())
		if (targetIds.length === 0) {
			setNotice('Rien à exporter.')
			return
		}
		const hasTransparentBg = !editor.getInstanceState().exportBackground
		await exportAs(editor, targetIds, {
			format: 'png',
			name: 'dessin',
			background: !hasTransparentBg,
		})
		setNotice('PNG exporté avec succès.')
	}, [])

	// Intégration dans le menu natif, le menu contextuel et les raccourcis clavier
	const overrides: TLUiOverrides = useMemo(
		() => ({
			actions(editor, actions) {
				return {
					...actions,
					// Lié directement au bouton "Charger un média" du menu natif
					'insert-media': {
						...actions['insert-media'],
						onSelect() {
							inputRef.current?.click()
						},
					},
					// Exporter en SVG avec tracés vectoriels personnalisés et gestion de transparence
					'export-as-svg': {
						...actions['export-as-svg'],
						onSelect() {
							const selected = editor.getSelectedShapeIds()
							const targetIds = selected.length > 0 ? selected : Array.from(editor.getCurrentPageShapeIds().values())
							handleExportSvg(targetIds)
						},
					},
					// Exporter en PNG avec gestion de transparence
					'export-as-png': {
						...actions['export-as-png'],
						onSelect() {
							const selected = editor.getSelectedShapeIds()
							const targetIds = selected.length > 0 ? selected : Array.from(editor.getCurrentPageShapeIds().values())
							handleExportPng(targetIds)
						},
					},
					'export-all-as-svg': {
						...actions['export-all-as-svg'],
						onSelect() {
							const targetIds = Array.from(editor.getCurrentPageShapeIds().values())
							handleExportSvg(targetIds)
						},
					},
					'export-all-as-png': {
						...actions['export-all-as-png'],
						onSelect() {
							const targetIds = Array.from(editor.getCurrentPageShapeIds().values())
							handleExportPng(targetIds)
						},
					},
					// Raccourci assigné directement à "Copier en tant que SVG"
					'copy-as-svg': {
						...actions['copy-as-svg'],
						kbd: 'cmd+shift+c,ctrl+shift+c',
						onSelect() {
							handleCopySvg()
						},
					},
					// Raccourci supprimé de "Copier en tant que PNG"
					'copy-as-png': {
						...actions['copy-as-png'],
						kbd: undefined,
					},
					'new-window': {
						id: 'new-window',
						label: 'New Window',
						kbd: 'alt+shift+n',
						onSelect() {
							handleNewWindow()
						},
					},
				}
			},
			tools(editor, tools) {
				return {
					...tools,
					pen: {
						id: 'pen',
						icon: 'tool-pencil',
						label: 'Stylo',
						kbd: 'p',
						onSelect() {
							editor.setCurrentTool('pen')
						},
					},
					'classic-brush': {
						id: 'classic-brush',
						icon: 'tool-pencil',
						label: 'Pinceau',
						kbd: 'b',
						onSelect() {
							editor.setCurrentTool('classic-brush')
						},
					},
					quill: {
						id: 'quill',
						icon: 'tool-pencil',
						label: 'Plume',
						kbd: 'q',
						onSelect() {
							editor.setCurrentTool('quill')
						},
					},
					'vector-arrow': {
						id: 'vector-arrow',
						icon: 'tool-arrow',
						label: 'Flèche',
						kbd: 'a',
						onSelect() {
							editor.setCurrentTool('vector-arrow')
						},
					},
					stamp: {
						id: 'stamp',
						icon: 'tool-stamp',
						label: 'Tampon',
						kbd: 't',
						onSelect() {
							editor.setCurrentTool('stamp')
						},
					},
					stabilo: {
						id: 'stabilo',
						icon: 'tool-highlight',
						label: 'Surligneur (Stabilo)',
						kbd: 'h',
						onSelect() {
							editor.setCurrentTool('stabilo')
						},
					},
					highlighter: {
						id: 'highlighter',
						icon: 'tool-highlight',
						label: 'Surligneur',
						kbd: 'h',
						onSelect() {
							editor.setCurrentTool('stabilo')
						},
					},
					highlight: {
						...tools['highlight'],
						onSelect() {
							editor.setCurrentTool('stabilo')
						},
					},
					'paint-bucket': {
						id: 'paint-bucket',
						icon: 'tool-fill',
						label: 'Seau de peinture',
						kbd: 'g',
						onSelect() {
							editor.setCurrentTool('paint-bucket')
						},
					},
				}
			},
			translations: {
				fr: {
					'context-menu.export-as': 'Exporter en tant que...',
					'context-menu.export-all-as': 'Exporter tout en tant que',
					'action.export-as-svg': 'Exporter en SVG',
					'action.export-as-svg.short': 'SVG',
					'action.export-as-png': 'Exporter en PNG',
					'action.export-as-png.short': 'PNG',
					'action.copy-as-svg': 'Copier en tant que SVG',
					'action.copy-as-svg.short': 'SVG',
					'action.copy-as-png': 'Copier en tant que PNG',
					'action.copy-as-png.short': 'PNG',
					'action.toggle-transparent': 'Fond transparent',
					'action.insert-media': 'Charger un média',
					'action.new-window': 'Nouvelle fenêtre',
					'tool.stamp': 'Tampon',
					'tool.pen': 'Stylo',
					'tool.stabilo': 'Surligneur (Stabilo)',
					'tool.highlighter': 'Surligneur',
					'tool.classic-brush': 'Pinceau',
					'tool.quill': 'Plume',
					'tool.vector-arrow': 'Flèche',
					'tool.paint-bucket': 'Seau de peinture',
					'menu.test-mode': 'Mode test (Console)',
					'menu.theme': 'Thème',
					'theme.light': 'Clair',
					'theme.dark': 'Sombre',
					'theme.system': 'Système',
				},
				en: {
					'context-menu.export-as': 'Exporter en tant que...',
					'context-menu.export-all-as': 'Exporter tout en tant que',
					'action.export-as-svg': 'Exporter en SVG',
					'action.export-as-svg.short': 'SVG',
					'action.export-as-png': 'Exporter en PNG',
					'action.export-as-png.short': 'PNG',
					'action.copy-as-svg': 'Copier en tant que SVG',
					'action.copy-as-svg.short': 'SVG',
					'action.copy-as-png': 'Copier en tant que PNG',
					'action.copy-as-png.short': 'PNG',
					'action.toggle-transparent': 'Fond transparent',
					'action.insert-media': 'Charger un média',
					'action.new-window': 'New Window',
					'tool.stamp': 'Stamp',
					'tool.pen': 'Pen',
					'tool.stabilo': 'Highlighter (Stabilo)',
					'tool.highlighter': 'Highlighter',
					'tool.classic-brush': 'Brush',
					'tool.quill': 'Quill',
					'tool.vector-arrow': 'Arrow',
					'tool.paint-bucket': 'Paint Bucket',
					'menu.test-mode': 'Test Mode (Console)',
					'menu.theme': 'Thème',
					'theme.light': 'Clair',
					'theme.dark': 'Sombre',
					'theme.system': 'Système',
				},
			},
		}),
		[handleExportSvg, handleExportPng, handleCopySvg, handleNewWindow]
	)

	// Menu burger principal avec New, New Window, Open, Save, Save As à plat tout en haut et Préférences personnalisées
	const CustomMainMenu = useCallback(() => {
		return (
			<DefaultMainMenu>
				<TldrawUiMenuGroup id="basic">
					<TldrawUiMenuItem id="new-project" label="New" onSelect={handleNew} />
					<TldrawUiMenuItem
						id="new-window"
						label="New Window"
						kbd="alt+shift+n"
						onSelect={handleNewWindow}
					/>
					<TldrawUiMenuItem id="open-file" label="Open" onSelect={triggerOpenFile} />
					<TldrawUiMenuItem
						id="import-from-icons"
						label="Importer depuis les icônes"
						onSelect={handleOpenIconLibrary}
					/>
					<TldrawUiMenuItem id="save-file" label="Save" kbd="cmd+s,ctrl+s" onSelect={handleSave} />
					<TldrawUiMenuItem
						id="save-file-as"
						label="Save As..."
						kbd="cmd+shift+s,ctrl+shift+s"
						onSelect={handleSaveAs}
					/>
					<EditSubmenu />
					<ViewSubmenu />
					<ExportFileContentSubMenu />
					<ExtrasGroup />
				</TldrawUiMenuGroup>
				<CustomPreferencesGroup testMode={testMode} onToggleTestMode={toggleTestMode} />
			</DefaultMainMenu>
		)
	}, [
		handleNew,
		handleNewWindow,
		triggerOpenFile,
		handleOpenIconLibrary,
		handleSave,
		handleSaveAs,
		testMode,
		toggleTestMode,
	])

	// Configuration des composants : Toolbar personnalisée avec outils groupés, Panneau de style et Menu des pages
	const components: TLComponents = useMemo(
		() => ({
			ContextMenu: IconContextMenu,
			MainMenu: CustomMainMenu,
			Toolbar: CustomToolbar,
			StylePanel: CustomStylePanel,
			PageMenu: CustomPageMenu,
		}),
		[CustomMainMenu]
	)

	// Enregistrement des icônes personnalisées dont l'icône carrée pour le tampon
	const assetUrls = useMemo(
		() => ({
			icons: {
				'tool-stamp': './icons/tool-stamp.svg',
				square: './icons/square.svg',
			},
		}),
		[]
	)

	// Interception du collage brut (Ctrl+V / Cmd+V) pour lire immédiatement le SVG depuis clipboardData
	const tldrawOptions = useMemo(
		() => ({
			onClipboardPasteRaw(info: TLClipboardPasteRawInfo) {
				if (info.source !== 'native-event') return
				const { clipboardData, point } = info
				const html = clipboardData?.getData('text/html') ?? ''
				if (html.includes('data-tldraw')) return

				const plain = clipboardData?.getData('text/plain') ?? ''
				if (isSvgMarkup(plain)) {
					enqueueSvgImportRef.current({
						name: 'SVG collé',
						source: 'paste',
						rawSvg: plain,
						point,
					})
					return false
				}

				const svgFiles = Array.from(clipboardData?.files ?? []).filter(isSvg)
				if (svgFiles.length > 0) {
					void Promise.all(
						svgFiles.map(async (f) => ({ name: f.name, text: await f.text() }))
					).then((items) => {
						for (const item of items) {
							enqueueSvgImportRef.current({
								name: item.name,
								source: 'paste',
								rawSvg: item.text,
								point,
							})
						}
					})
					return false
				}

				const hasAnyClipboardData =
					plain.length > 0 ||
					html.length > 0 ||
					(clipboardData?.files?.length ?? 0) > 0 ||
					(clipboardData?.items?.length ?? 0) > 0
				if (!hasAnyClipboardData && clipboardWriteFailedRef.current && lastCopiedSvgRef.current) {
					enqueueSvgImportRef.current({
						name: 'SVG copié',
						source: 'paste',
						rawSvg: lastCopiedSvgRef.current,
						point,
					})
					return false
				}
			},
		}),
		[]
	)

	return (
		<div
			ref={rootContainerRef}
			style={{
				position: 'fixed',
				inset: 0,
				display: 'flex',
				flexDirection: 'row',
				overflow: 'hidden',
			}}
		>
			{testMode && (
				<TestModeConsole
					onClose={() => {
						setTestMode(false)
						logDiagnostic('system', 'event', 'Console Test Mode fermée')
					}}
					onCopyLogs={handleCopyLogs}
				/>
			)}
			<div style={{ position: 'relative', flex: 1, minWidth: 0, height: '100%' }}>
			<Tldraw
				licenseKey={tldrawLicenseKey}
				snapshot={initialSnapshot}
				shapeUtils={shapeUtils}
				tools={tools}
				components={components}
				overrides={overrides}
				assetUrls={assetUrls}
				options={tldrawOptions}
				onMount={(editor) => {
					editorRef.current = editor

					// Import vectoriel ou SVG recolorable via inspecteur (Ctrl+V, menu contextuel Coller ou glisser-déposer)
					const prevFilesHandler = (
						editor as unknown as {
							externalContentHandlers?: {
								files?: (info: { files: File[]; point?: { x: number; y: number } }) => Promise<void>
							}
						}
					).externalContentHandlers?.files

					editor.registerExternalContentHandler('files', async ({ files, point }) => {
						const svgFiles = files.filter(isSvg)
						const otherFiles = files.filter((f) => !isSvg(f))
						for (const file of svgFiles) {
							enqueueSvgImportRef.current({
								name: file.name,
								source: 'drop',
								rawSvg: await file.text(),
								point,
							})
						}
						if (otherFiles.length > 0 && prevFilesHandler) {
							const converted = await Promise.all(otherFiles.map(toSupportedFile))
							await prevFilesHandler({ files: converted, point })
						}
					})
					editor.registerExternalContentHandler('svg-text', async ({ point, text }) => {
						enqueueSvgImportRef.current({
							name: 'SVG collé',
							source: 'paste',
							rawSvg: text,
							point,
						})
					})
					editor.registerExternalContentHandler('text', async ({ point, text, html }) => {
						if (isSvgMarkup(text)) {
							enqueueSvgImportRef.current({
								name: 'SVG collé',
								source: 'paste',
								rawSvg: text,
								point,
							})
							return
						}
						await defaultHandleExternalTextContent(editor, { point, text, html })
					})

					// Sauvegarde automatique dans localStorage à chaque modification du document
					let saveTimer: ReturnType<typeof setTimeout> | null = null

					const performAutoSave = () => {
						try {
							const snapshot = editor.getSnapshot()
							localStorage.setItem(autosaveKey, JSON.stringify(snapshot))
						} catch (error) {
							console.warn('Erreur lors de la sauvegarde automatique dans localStorage :', error)
						}
					}

					// Écoute les modifications utilisateur sur le document
					const unlisten = editor.store.listen(
						() => {
							if (saveTimer) clearTimeout(saveTimer)
							saveTimer = setTimeout(performAutoSave, 400)
						},
						{ scope: 'document', source: 'user' }
					)

					// Sauvegarde immédiate lors du rafraîchissement ou fermeture de page
					const handleBeforeUnload = () => {
						if (saveTimer) clearTimeout(saveTimer)
						performAutoSave()
					}
					window.addEventListener('beforeunload', handleBeforeUnload)

					return () => {
						unlisten()
						window.removeEventListener('beforeunload', handleBeforeUnload)
						if (saveTimer) clearTimeout(saveTimer)
					}
				}}
			>
				<ThemeColorSync />
			</Tldraw>

			{/* Fichiers média (SVG, images, HEIC) */}
			<input
				ref={inputRef}
				type="file"
				accept=".png,.jpg,.jpeg,.heic,.heif,.svg,image/*"
				multiple
				hidden
				onChange={(e) => {
					handleFiles(e.target.files)
					e.target.value = ''
				}}
			/>

			{/* Fichiers .tldr */}
			<input
				ref={tldrInputRef}
				id="tldr-input"
				type="file"
				accept=".tldr"
				hidden
				onChange={(e) => {
					handleOpen(e.target.files?.[0])
					e.target.value = ''
				}}
			/>

			{/* Confirmation visuelle "Saved" */}
			{savedFeedback && (
				<div
					role="status"
					aria-live="polite"
					data-testid="save-feedback"
					style={{
						position: 'absolute',
						top: 14,
						left: '50%',
						transform: 'translateX(-50%)',
						display: 'inline-flex',
						alignItems: 'center',
						gap: 7,
						padding: '6px 14px',
						borderRadius: 999,
						background: 'var(--tl-color-panel, #ffffff)',
						color: 'var(--tl-color-text, #1d1d1d)',
						border: '1px solid rgba(47, 158, 68, 0.38)',
						boxShadow: '0 2px 10px rgba(0, 0, 0, 0.14)',
						fontFamily: 'system-ui, -apple-system, sans-serif',
						fontSize: 13,
						fontWeight: 600,
						zIndex: 1100,
						pointerEvents: 'none',
					}}
				>
					<svg
						width="15"
						height="15"
						viewBox="0 0 24 24"
						fill="none"
						stroke="#2f9e44"
						strokeWidth="2.6"
						strokeLinecap="round"
						strokeLinejoin="round"
						style={{ flexShrink: 0 }}
					>
						<polyline points="20 6 9 17 4 12" />
					</svg>
					<span>Saved</span>
					{savedFileName && (
						<span style={{ fontWeight: 400, fontSize: 12, opacity: 0.68 }}>
							— {savedFileName}
						</span>
					)}
				</div>
			)}

			{/* Modale de repli "Save As" si le navigateur/iframe bloque showSaveFilePicker */}
			{isSaveAsOpen && (
				<div
					style={{
						position: 'fixed',
						inset: 0,
						background: 'rgba(0, 0, 0, 0.35)',
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						zIndex: 1200,
					}}
					onClick={() => setIsSaveAsOpen(false)}
				>
					<form
						onClick={(e) => e.stopPropagation()}
						onSubmit={(e) => {
							e.preventDefault()
							confirmFallbackSaveAs(saveAsModalName)
						}}
						style={{
							width: 320,
							padding: 16,
							borderRadius: 10,
							background: 'var(--tl-color-panel, #ffffff)',
							color: 'var(--tl-color-text, #1d1d1d)',
							boxShadow: '0 8px 28px rgba(0, 0, 0, 0.22)',
							fontFamily: 'system-ui, -apple-system, sans-serif',
							display: 'flex',
							flexDirection: 'column',
							gap: 12,
						}}
					>
						<div style={{ fontSize: 14, fontWeight: 600 }}>Save As</div>
						<input
							type="text"
							autoFocus
							value={saveAsModalName}
							onChange={(e) => setSaveAsModalName(e.target.value)}
							placeholder="dessin"
							style={{
								padding: '7px 10px',
								fontSize: 13,
								borderRadius: 6,
								border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.35))',
								background: 'var(--tl-color-input, transparent)',
								color: 'inherit',
								outline: 'none',
							}}
						/>
						<div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
							<button
								type="button"
								onClick={() => setIsSaveAsOpen(false)}
								style={{
									padding: '6px 12px',
									fontSize: 12,
									borderRadius: 6,
									border: '1px solid var(--tl-color-divider, rgba(128, 128, 128, 0.3))',
									background: 'transparent',
									color: 'inherit',
									cursor: 'pointer',
								}}
							>
								Cancel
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
								Save
							</button>
						</div>
					</form>
				</div>
			)}

			{/* Message d'information */}
			{notice && !savedFeedback && (
				<div
					style={{
						position: 'absolute',
						top: 12,
						left: '50%',
						transform: 'translateX(-50%)',
						maxWidth: 420,
						padding: '6px 10px',
						borderRadius: 8,
						background: 'var(--tl-color-panel, #fff)',
						boxShadow: '0 1px 6px rgba(0, 0, 0, 0.18)',
						fontFamily: 'system-ui, sans-serif',
						fontSize: 12,
						zIndex: 1000,
					}}
				>
					{notice}
				</div>
			)}
			{/* Diagnostic clair si tldraw masque le canvas après 5 s (clé de licence manquante ou expirée en production) */}
			{licenseBlocked && (
				<div
					role="alert"
					style={{
						position: 'fixed',
						inset: 0,
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						padding: 24,
						background: '#f8f9fa',
						color: '#1d1d1d',
						fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
						zIndex: 2000,
					}}
				>
					<div
						style={{
							width: '100%',
							maxWidth: 560,
							display: 'flex',
							flexDirection: 'column',
							gap: 12,
							padding: 22,
							borderRadius: 10,
							background: '#ffffff',
							border: '1px solid #e0e3e7',
							boxShadow: '0 8px 30px rgba(0, 0, 0, 0.08)',
						}}
					>
						<h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#c92a2a' }}>
							Canvas hidden: tldraw license key required
						</h1>
						<p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: '#343a40' }}>
							In packaged production builds (<code>file://</code>), tldraw hides the editor 5 seconds after
							startup if no valid license key is provided (<code>tl-license-expired</code>).
						</p>
						<div
							style={{
								padding: 12,
								borderRadius: 6,
								background: '#f1f3f5',
								border: '1px solid #dee2e6',
								fontSize: 12,
								lineHeight: 1.5,
							}}
						>
							<div><strong>Fix for packaged builds:</strong></div>
							<div>
								1. Copy <code>.env.example</code> to <code>.env</code> and set{' '}
								<code>VITE_TLDRAW_LICENSE_KEY=&lt;your-key&gt;</code>.
							</div>
							<div>
								2. Rebuild with <code>npm run electron:build</code>.
							</div>
							<div style={{ marginTop: 6, opacity: 0.78 }}>
								For local development without a key, run <code>npm run electron:dev</code>.
							</div>
						</div>
						<p style={{ margin: 0, fontSize: 12, color: '#6c757d' }}>
							Any autosaved work remains preserved in this window&apos;s local storage.
						</p>
						<div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
							<button
								type="button"
								onClick={() => window.location.reload()}
								style={{
									padding: '7px 14px',
									fontSize: 12,
									fontWeight: 600,
									borderRadius: 6,
									border: 'none',
									background: '#2f80ed',
									color: '#ffffff',
									cursor: 'pointer',
								}}
							>
								Reload
							</button>
						</div>
					</div>
				</div>
			)}
			</div>
			{pendingSvgQueue.length > 0 && (
				<SvgImportModal
					item={pendingSvgQueue[0]}
					queueRemaining={pendingSvgQueue.length - 1}
					onConfirm={(svgText, mode) => {
						void handleConfirmSvgImport(pendingSvgQueue[0], svgText, mode)
					}}
					onCancel={() => handleCancelSvgImport(pendingSvgQueue[0])}
				/>
			)}
			{iconLibraryOpen && (
				<IconLibraryModal
					icons={mergedLibraryIcons}
					hasSelection={iconLibraryHasSelection}
					onSelectIcon={handleSelectLibraryIcon}
					onDeleteCustomIcon={handleDeleteCustomLibraryIcon}
					onAddSelection={handleRequestAddSelectionToIcons}
					onClose={() => setIconLibraryOpen(false)}
				/>
			)}
			{saveIconDraft && (
				<SaveIconModal
					svg={saveIconDraft.svg}
					viewBox={saveIconDraft.viewBox}
					defaultLabel={saveIconDraft.defaultLabel}
					error={saveIconDraft.error}
					onConfirm={handleConfirmSaveIcon}
					onCancel={() => setSaveIconDraft(null)}
				/>
			)}
		</div>
	)
}

export default App
