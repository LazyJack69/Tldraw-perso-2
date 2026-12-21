const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const DIST_INDEX_PATH = path.resolve(__dirname, '../dist/index.html')
const DIST_INDEX_URL = pathToFileURL(DIST_INDEX_PATH).href
const PRELOAD_PATH = path.resolve(__dirname, 'preload.cjs')

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

// Tracks open windows and the exact file paths approved via native Open/Save dialogs per window
const windows = new Set()
const approvedFilePaths = new Map() // webContents.id -> Set<resolvedPath>

function getDevServerUrl() {
	const raw = process.env.VITE_DEV_SERVER_URL
	if (!raw) return null
	try {
		const parsed = new URL(raw)
		const isLocalHost =
			parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
		if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isLocalHost) {
			return parsed.origin
		}
	} catch {
		return null
	}
	return null
}

const DEV_SERVER_ORIGIN = getDevServerUrl()

function isTrustedAppUrl(rawUrl) {
	if (typeof rawUrl !== 'string' || !rawUrl) return false
	try {
		const parsed = new URL(rawUrl)
		if (DEV_SERVER_ORIGIN && parsed.origin === DEV_SERVER_ORIGIN) {
			return true
		}
		if (parsed.protocol === 'file:') {
			const cleanHref = `${parsed.origin}${parsed.pathname}`.toLowerCase()
			return cleanHref === DIST_INDEX_URL.toLowerCase()
		}
	} catch {
		return false
	}
	return false
}

function isSafeExternalUrl(rawUrl) {
	try {
		const parsed = new URL(rawUrl)
		return parsed.protocol === 'https:' || parsed.protocol === 'http:'
	} catch {
		return false
	}
}

function createSessionId() {
	return `w-${crypto.randomUUID().slice(0, 8)}`
}

function sanitizeSessionId(raw) {
	if (typeof raw === 'string' && SESSION_ID_RE.test(raw.trim())) {
		return raw.trim()
	}
	return createSessionId()
}

function ensureTldrExtension(filename) {
	const base = path.basename(typeof filename === 'string' ? filename.trim() : '') || 'dessin'
	return /\.tldr$/i.test(base) ? base : `${base}.tldr`
}

function getApprovedSet(webContentsId) {
	let set = approvedFilePaths.get(webContentsId)
	if (!set) {
		set = new Set()
		approvedFilePaths.set(webContentsId, set)
	}
	return set
}

function assertTrustedSender(event) {
	const senderUrl = event.senderFrame?.url || event.sender?.getURL?.() || ''
	if (!isTrustedAppUrl(senderUrl)) {
		throw new Error('Blocked IPC call from untrusted origin')
	}
}

function extractWindowSessionIdFromUrl(rawUrl) {
	try {
		const parsed = new URL(rawUrl)
		const candidate = parsed.searchParams.get('window')
		return candidate && SESSION_ID_RE.test(candidate) ? candidate : createSessionId()
	} catch {
		return createSessionId()
	}
}

function createWindow(sessionId = 'default', referenceWindow = null) {
	const bounds = referenceWindow && !referenceWindow.isDestroyed()
		? referenceWindow.getBounds()
		: null

	const win = new BrowserWindow({
		width: bounds ? bounds.width : 1280,
		height: bounds ? bounds.height : 840,
		minWidth: 640,
		minHeight: 480,
		x: bounds ? bounds.x + 28 : undefined,
		y: bounds ? bounds.y + 28 : undefined,
		show: false,
		title: sessionId === 'default' ? 'Tldraw Perso' : 'New Window — Tldraw Perso',
		backgroundColor: '#f9fafb',
		autoHideMenuBar: true,
		webPreferences: {
			preload: PRELOAD_PATH,
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
		},
	})

	const webContentsId = win.webContents.id
	windows.add(win)

	win.once('ready-to-show', () => {
		if (!win.isDestroyed()) win.show()
	})

	win.on('closed', () => {
		windows.delete(win)
		approvedFilePaths.delete(webContentsId)
	})

	// Allow clipboard permissions strictly for trusted app pages
	win.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
		const url = webContents.getURL()
		const allowed =
			isTrustedAppUrl(url) &&
			(permission === 'clipboard-read' || permission === 'clipboard-sanitized-write')
		callback(allowed)
	})

	// Intercept window.open calls so internal windows open natively and external links open in browser
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (isTrustedAppUrl(url)) {
			const nextSession = extractWindowSessionIdFromUrl(url)
			createWindow(nextSession, win)
			return { action: 'deny' }
		}
		if (isSafeExternalUrl(url)) {
			void shell.openExternal(url)
		}
		return { action: 'deny' }
	})

	// Prevent unexpected navigation away from the app bundle / dev origin
	win.webContents.on('will-navigate', (event, url) => {
		if (isTrustedAppUrl(url)) return
		event.preventDefault()
		if (isSafeExternalUrl(url)) {
			void shell.openExternal(url)
		}
	})

	// Dev-friendly shortcuts (F12 / Ctrl+Shift+I) without exposing a full Windows menu bar
	win.webContents.on('before-input-event', (event, input) => {
		if (input.type !== 'keyDown') return
		const isDevMode = Boolean(DEV_SERVER_ORIGIN) || !app.isPackaged
		if (
			isDevMode &&
			(input.key === 'F12' ||
				((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i'))
		) {
			event.preventDefault()
			win.webContents.toggleDevTools()
		}
	})

	if (DEV_SERVER_ORIGIN) {
		const devUrl = new URL(DEV_SERVER_ORIGIN)
		if (sessionId !== 'default') {
			devUrl.searchParams.set('window', sessionId)
		}
		void win.loadURL(devUrl.toString())
	} else {
		const query = sessionId !== 'default' ? { window: sessionId } : undefined
		void win.loadFile(DIST_INDEX_PATH, { query })
	}

	return win
}

ipcMain.handle('window:open-new', (event, rawSessionId) => {
	assertTrustedSender(event)
	const parentWin = BrowserWindow.fromWebContents(event.sender)
	const nextSessionId = sanitizeSessionId(rawSessionId)
	createWindow(nextSessionId, parentWin)
	return { ok: true, sessionId: nextSessionId }
})

ipcMain.handle('file:open-tldr', async (event) => {
	assertTrustedSender(event)
	const win = BrowserWindow.fromWebContents(event.sender)
	const result = await dialog.showOpenDialog(win || undefined, {
		title: 'Open Tldraw Document',
		properties: ['openFile'],
		filters: [
			{ name: 'Tldraw Document', extensions: ['tldr', 'json'] },
			{ name: 'All Files', extensions: ['*'] },
		],
	})

	if (result.canceled || result.filePaths.length === 0) {
		return { canceled: true }
	}

	const resolvedPath = path.resolve(result.filePaths[0])
	try {
		const content = await fs.readFile(resolvedPath, 'utf8')
		getApprovedSet(event.sender.id).add(resolvedPath)
		return {
			canceled: false,
			filePath: resolvedPath,
			fileName: path.basename(resolvedPath),
			content,
		}
	} catch (error) {
		return {
			canceled: false,
			error: error instanceof Error ? error.message : 'Unable to read file',
		}
	}
})

ipcMain.handle('file:save-tldr', async (event, payload) => {
	assertTrustedSender(event)
	if (!payload || typeof payload !== 'object' || typeof payload.content !== 'string') {
		return { canceled: false, error: 'Invalid save payload' }
	}

	const win = BrowserWindow.fromWebContents(event.sender)
	const approved = getApprovedSet(event.sender.id)
	const forceSaveAs = Boolean(payload.forceSaveAs)
	const requestedPath = typeof payload.filePath === 'string' && payload.filePath
		? path.resolve(payload.filePath)
		: null

	let targetPath = null
	if (!forceSaveAs && requestedPath && approved.has(requestedPath)) {
		targetPath = requestedPath
	} else {
		const defaultName = ensureTldrExtension(payload.suggestedName || 'dessin')
		const saveResult = await dialog.showSaveDialog(win || undefined, {
			title: forceSaveAs ? 'Save Document As' : 'Save Document',
			defaultPath: defaultName,
			filters: [
				{ name: 'Tldraw Document', extensions: ['tldr'] },
				{ name: 'JSON', extensions: ['json'] },
			],
		})
		if (saveResult.canceled || !saveResult.filePath) {
			return { canceled: true }
		}
		targetPath = path.resolve(saveResult.filePath)
		approved.add(targetPath)
	}

	try {
		await fs.writeFile(targetPath, payload.content, 'utf8')
		return {
			canceled: false,
			filePath: targetPath,
			fileName: path.basename(targetPath),
		}
	} catch (error) {
		return {
			canceled: false,
			error: error instanceof Error ? error.message : 'Unable to write file',
		}
	}
})

ipcMain.handle('clipboard:write-text', (event, text) => {
	assertTrustedSender(event)
	if (typeof text !== 'string' || !text) {
		return false
	}
	clipboard.writeText(text)
	return true
})

app.whenReady().then(() => {
	// Keep canvas uncluttered on Windows/Linux (standard edit/clipboard shortcuts remain active)
	if (process.platform === 'darwin') {
		Menu.setApplicationMenu(
			Menu.buildFromTemplate([
				{ role: 'appMenu' },
				{
					label: 'File',
					submenu: [
						{
							label: 'New Window',
							accelerator: 'Alt+Shift+N',
							click: () => createWindow(createSessionId(), BrowserWindow.getFocusedWindow()),
						},
						{ role: 'close' },
					],
				},
				{ role: 'editMenu' },
				{ role: 'viewMenu' },
				{ role: 'windowMenu' },
			])
		)
	} else {
		Menu.setApplicationMenu(null)
	}

	createWindow('default')

	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			createWindow('default')
		}
	})
})

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') {
		app.quit()
	}
})
