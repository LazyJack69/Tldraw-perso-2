const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const DIST_DIR = path.resolve(__dirname, '../dist')
const DIST_INDEX_PATH = path.resolve(DIST_DIR, 'index.html')
const DIST_INDEX_URL = pathToFileURL(DIST_INDEX_PATH).href
const PRELOAD_PATH = path.resolve(__dirname, 'preload.cjs')

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/
const PREFERRED_LOCAL_PORT = 45817
const IS_TEST_MODE_FLAG =
	process.argv.includes('--test-mode') ||
	process.env.VITE_TEST_MODE === '1' ||
	process.env.TEST_MODE === '1'

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.json': 'application/json; charset=utf-8',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.wasm': 'application/wasm',
	'.map': 'application/json; charset=utf-8',
}

// Tracks open windows and the exact file paths approved via native Open/Save dialogs per window
const windows = new Set()
const approvedFilePaths = new Map() // webContents.id -> Set<resolvedPath>
let localServer = null
let localServerOrigin = null

process.on('uncaughtException', (error) => {
	console.error('[Electron uncaughtException]', error)
})

process.on('unhandledRejection', (reason) => {
	console.error('[Electron unhandledRejection]', reason)
})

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
		if (localServerOrigin && parsed.origin === localServerOrigin) {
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

function listenOnLoopback(server, port) {
	return new Promise((resolve, reject) => {
		const onError = (err) => {
			server.off('listening', onListening)
			reject(err)
		}
		const onListening = () => {
			server.off('error', onError)
			resolve(server.address())
		}
		server.once('error', onError)
		server.once('listening', onListening)
		server.listen(port, '127.0.0.1')
	})
}

async function startLocalStaticServer() {
	if (localServer && localServerOrigin) return localServerOrigin

	const server = http.createServer(async (req, res) => {
		const method = (req.method || 'GET').toUpperCase()
		if (method !== 'GET' && method !== 'HEAD') {
			res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
			res.end('Method Not Allowed')
			return
		}

		let pathname = '/'
		try {
			const parsed = new URL(req.url || '/', 'http://127.0.0.1')
			pathname = decodeURIComponent(parsed.pathname)
		} catch {
			res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
			res.end('Bad Request')
			return
		}

		const relative = pathname.replace(/^[/\\]+/, '')
		let targetPath = relative ? path.resolve(DIST_DIR, relative) : DIST_INDEX_PATH

		if (targetPath !== DIST_DIR && !targetPath.startsWith(DIST_DIR + path.sep)) {
			res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
			res.end('Forbidden')
			return
		}

		let ext = path.extname(targetPath).toLowerCase()
		try {
			const stat = await fs.stat(targetPath)
			if (stat.isDirectory()) {
				targetPath = path.join(targetPath, 'index.html')
				ext = '.html'
			}
		} catch {
			// SPA fallback only for extensionless routes; return 404 for missing static assets
			if (!ext) {
				targetPath = DIST_INDEX_PATH
				ext = '.html'
			} else {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
				res.end('Not Found')
				return
			}
		}

		try {
			const data = await fs.readFile(targetPath)
			const contentType = MIME_TYPES[ext] || 'application/octet-stream'
			res.writeHead(200, {
				'Content-Type': contentType,
				'Content-Length': data.length,
				'X-Content-Type-Options': 'nosniff',
				'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
			})
			if (method === 'HEAD') {
				res.end()
			} else {
				res.end(data)
			}
		} catch {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
			res.end('Not Found')
		}
	})

	let address
	try {
		// Prefer a stable loopback port so localStorage autosave persists across restarts
		address = await listenOnLoopback(server, PREFERRED_LOCAL_PORT)
	} catch {
		// Fall back to an OS-assigned dynamic port if the preferred port is already in use
		address = await listenOnLoopback(server, 0)
	}

	if (!address || typeof address === 'string') {
		server.close()
		throw new Error('Unable to determine internal HTTP server port')
	}

	localServer = server
	localServerOrigin = `http://127.0.0.1:${address.port}`
	return localServerOrigin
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

	// Surface renderer crashes, load failures, and error/warning console messages clearly
	win.webContents.on('render-process-gone', (_event, details) => {
		console.error('[Electron render-process-gone]', details)
	})

	win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
		if (!isMainFrame) return
		console.error('[Electron did-fail-load]', { errorCode, errorDescription, validatedURL })
	})

	win.webContents.on('console-message', (_event, details) => {
		if (!details || details.level < 2) return
		const prefix = details.level >= 3 ? '[Renderer ERROR]' : '[Renderer WARN]'
		const loc = details.sourceUrl ? ` (${details.sourceUrl}:${details.lineNumber})` : ''
		console.error(`${prefix} ${details.message}${loc}`)
	})

	// Dev-friendly shortcuts (F12 / Ctrl+Shift+I) without exposing a full Windows menu bar
	win.webContents.on('before-input-event', (event, input) => {
		if (input.type !== 'keyDown') return
		const allowDevTools = Boolean(DEV_SERVER_ORIGIN) || !app.isPackaged || process.env.TLDRAW_DEBUG === '1'
		if (
			allowDevTools &&
			(input.key === 'F12' ||
				((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i'))
		) {
			event.preventDefault()
			win.webContents.toggleDevTools()
		}
	})

	const targetOrigin = DEV_SERVER_ORIGIN || localServerOrigin
	if (targetOrigin) {
		const appUrl = new URL(targetOrigin)
		if (sessionId !== 'default') {
			appUrl.searchParams.set('window', sessionId)
		}
		if (IS_TEST_MODE_FLAG) {
			appUrl.searchParams.set('testMode', '1')
		}
		void win.loadURL(appUrl.toString())
	} else {
		const query = {}
		if (sessionId !== 'default') query.window = sessionId
		if (IS_TEST_MODE_FLAG) query.testMode = '1'
		void win.loadFile(DIST_INDEX_PATH, { query: Object.keys(query).length > 0 ? query : undefined })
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

ipcMain.handle('devtools:toggle', (event) => {
	assertTrustedSender(event)
	const win = BrowserWindow.fromWebContents(event.sender)
	if (!win || win.isDestroyed()) {
		return { open: false }
	}
	if (win.webContents.isDevToolsOpened()) {
		win.webContents.closeDevTools()
		return { open: false }
	}
	win.webContents.openDevTools({ mode: 'detach' })
	return { open: true }
})

ipcMain.handle('app:get-runtime-info', (event) => {
	assertTrustedSender(event)
	return {
		isPackaged: app.isPackaged,
		testMode: IS_TEST_MODE_FLAG,
		origin: DEV_SERVER_ORIGIN || localServerOrigin || null,
		platform: process.platform,
		version: app.getVersion(),
	}
})

app.whenReady().then(async () => {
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

	if (!DEV_SERVER_ORIGIN) {
		try {
			await startLocalStaticServer()
		} catch (error) {
			console.error('[Electron] Failed to start internal HTTP server, falling back to file://', error)
		}
	}

	createWindow('default')

	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			createWindow('default')
		}
	})
})

app.on('will-quit', () => {
	if (localServer) {
		localServer.close()
		localServer = null
		localServerOrigin = null
	}
})

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') {
		app.quit()
	}
})
