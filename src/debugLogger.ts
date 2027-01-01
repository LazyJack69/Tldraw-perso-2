export type LogLevel = 'info' | 'warn' | 'error' | 'event'

export type LogCategory =
	| 'console'
	| 'rejection'
	| 'ipc'
	| 'clipboard'
	| 'svg'
	| 'paint-bucket'
	| 'system'

export interface DiagnosticLogEntry {
	id: number
	timestamp: number
	level: LogLevel
	category: LogCategory
	message: string
	detail?: string
}

const MAX_LOG_ENTRIES = 300

let nextId = 1
let entries: DiagnosticLogEntry[] = []
const listeners = new Set<() => void>()
let interceptorsInstalled = false

function emit() {
	for (const listener of listeners) {
		listener()
	}
}

function formatUnknown(value: unknown): string {
	if (typeof value === 'string') return value
	if (value instanceof Error) {
		return value.stack ? `${value.name}: ${value.message}\n${value.stack}` : `${value.name}: ${value.message}`
	}
	try {
		return JSON.stringify(value)
	} catch {
		return String(value)
	}
}

export function logDiagnostic(
	category: LogCategory,
	level: LogLevel,
	message: string,
	detail?: unknown
): void {
	const entry: DiagnosticLogEntry = {
		id: nextId++,
		timestamp: Date.now(),
		level,
		category,
		message,
		detail: detail === undefined ? undefined : formatUnknown(detail),
	}
	entries = [...entries.slice(-(MAX_LOG_ENTRIES - 1)), entry]
	emit()
}

export function clearDiagnosticLogs(): void {
	entries = []
	emit()
}

export function getDiagnosticLogsSnapshot(): DiagnosticLogEntry[] {
	return entries
}

export function subscribeDiagnosticLogs(listener: () => void): () => void {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

export function isTestModeFlagActive(): boolean {
	if (typeof window === 'undefined') return false
	try {
		const envFlag = (import.meta.env.VITE_TEST_MODE as string | undefined)?.trim()
		if (envFlag === '1' || envFlag?.toLowerCase() === 'true') return true
		const params = new URLSearchParams(window.location.search)
		const q = params.get('testMode')?.trim().toLowerCase()
		if (q === '1' || q === 'true') return true
	} catch {
		// Ignore URL parsing errors
	}
	return false
}

export function installDiagnosticInterceptors(): void {
	if (typeof window === 'undefined' || interceptorsInstalled) return
	interceptorsInstalled = true

	const origWarn = console.warn.bind(console)
	const origError = console.error.bind(console)

	console.warn = (...args: unknown[]) => {
		origWarn(...args)
		const text = args.map((a) => (typeof a === 'string' ? a : formatUnknown(a))).join(' ')
		logDiagnostic('console', 'warn', text.slice(0, 600), args.length > 1 ? text : undefined)
	}

	console.error = (...args: unknown[]) => {
		origError(...args)
		const text = args.map((a) => (typeof a === 'string' ? a : formatUnknown(a))).join(' ')
		logDiagnostic('console', 'error', text.slice(0, 600), args.length > 1 ? text : undefined)
	}

	window.addEventListener(
		'error',
		(event) => {
			if (
				event.message === 'ResizeObserver loop completed with undelivered notifications.' ||
				event.message === 'ResizeObserver loop limit exceeded'
			) {
				return
			}
			logDiagnostic(
				'console',
				'error',
				event.message || 'Uncaught window error',
				event.error ?? `${event.filename}:${event.lineno}:${event.colno}`
			)
		},
		true
	)

	window.addEventListener('unhandledrejection', (event) => {
		logDiagnostic('rejection', 'error', 'Unhandled promise rejection', event.reason)
	})

	logDiagnostic('system', 'info', 'Diagnostic logger initialized', {
		protocol: window.location.protocol,
		origin: window.location.origin,
		isElectron: Boolean(window.electronAPI?.isElectron),
	})
}
