import {
	type Editor,
	parseTldrawJsonFile,
	serializeTldrawJson,
	TLDRAW_FILE_EXTENSION,
} from 'tldraw'

export const TLDR_EXTENSION = TLDRAW_FILE_EXTENSION // '.tldr'
export const TLDR_MIMETYPE = 'application/vnd.tldraw+json'

export type LoadError =
	| { type: 'empty' }
	| { type: 'notTldraw'; cause?: unknown }
	| { type: 'versionTooNew'; version: number }
	| { type: 'invalidRecords'; cause?: unknown }
	| { type: 'migrationFailed'; reason?: unknown }
	| { type: 'cancelled' }
	| { type: 'unknown'; cause?: unknown }

// Sérialise l'état actuel de l'éditeur en un JSON .tldr (string)
export async function serializeEditor(editor: Editor): Promise<string> {
	return serializeTldrawJson(editor)
}

// Télécharge le dessin actuel sous forme de fichier .tldr
export function downloadTldr(filename: string, json: string) {
	const url = URL.createObjectURL(new Blob([json], { type: TLDR_MIMETYPE }))
	const link = document.createElement('a')
	link.href = url
	link.download = filename.endsWith(TLDR_EXTENSION) ? filename : filename + TLDR_EXTENSION
	document.body.appendChild(link)
	link.click()
	link.remove()
	URL.revokeObjectURL(url)
}

// Lit un fichier .tldr (ou un JSON compatible) et renvoie le store migré, ou lance une erreur structurée
export function parseTldrFile(file: File): Promise<{ json: string }> {
	return new Promise((resolve, reject) => {
		if (!file) {
			reject({ type: 'empty' } as LoadError)
			return
		}
		const reader = new FileReader()
		reader.onload = () => resolve({ json: String(reader.result) })
		reader.onerror = () => reject({ type: 'unknown', cause: reader.error } as LoadError)
		reader.readAsText(file)
	})
}

// Charge un JSON .tldr dans l'éditeur (migration + snapshot). Renvoie true si le chargement a succeed.
export function loadTldrIntoEditor(editor: Editor, json: string): LoadError | null {
	const result = parseTldrawJsonFile({ schema: editor.store.schema, json })
	if (!result.ok) {
		switch (result.error.type) {
			case 'notATldrawFile':
				return { type: 'notTldraw', cause: result.error.cause }
			case 'fileFormatVersionTooNew':
				return { type: 'versionTooNew', version: result.error.version }
			case 'migrationFailed':
				return { type: 'migrationFailed', reason: result.error.reason }
			case 'invalidRecords':
				return { type: 'invalidRecords', cause: result.error.cause }
			case 'v1File':
				// Fichiers tldraw v1 : on les charge directement
				return { type: 'unknown' }
			default:
				return { type: 'unknown' }
		}
	}

	editor.loadSnapshot(result.value.getStoreSnapshot())
	editor.clearHistory()
	return null
}

// Crée un dessin vide : supprime tous les shapes de la page courante
export function newDocument(editor: Editor) {
	editor.markHistoryStoppingPoint('new-document')
	editor.deleteShapes(editor.getCurrentPageShapesSorted().map((s) => s.id))
	editor.clearHistory()
}

// Ouvre un sélecteur de fichier et renvoie le fichier choisi, ou null si annulé
export async function pickFile(accept = `${TLDR_EXTENSION},${TLDR_MIMETYPE},.json`): Promise<File | null> {
	return new Promise((resolve) => {
		const input = document.createElement('input')
		input.type = 'file'
		input.accept = accept
		input.onchange = () => resolve(input.files?.[0] ?? null)
		input.oncancel = () => resolve(null)
		input.click()
	})
}

// Message d'erreur lisible en français
export function loadErrorMessage(error: LoadError): string {
	switch (error.type) {
		case 'empty':
			return 'Aucun fichier sélectionné.'
		case 'notTldraw':
			return 'Ce fichier n’est pas un fichier tldraw (.tldr) valide.'
		case 'versionTooNew':
			return `Ce fichier utilise une version (.tldr v${error.version}) trop récente pour être ouvert.`
		case 'invalidRecords':
			return 'Le fichier est corrompu : impossible de lire les enregistrements.'
		case 'migrationFailed':
			return 'Le fichier est corrompu : la migration a échoué.'
		case 'cancelled':
			return ''
		default:
			return "Impossible d'ouvrir ce fichier."
	}
}