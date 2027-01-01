import { useMemo, useState, useSyncExternalStore } from 'react'
import {
	type DiagnosticLogEntry,
	type LogCategory,
	clearDiagnosticLogs,
	getDiagnosticLogsSnapshot,
	subscribeDiagnosticLogs,
} from './debugLogger'

type FilterId = 'all' | 'errors' | LogCategory

const FILTERS: Array<{ id: FilterId; label: string }> = [
	{ id: 'all', label: 'Tous' },
	{ id: 'errors', label: 'Erreurs' },
	{ id: 'svg', label: 'SVG' },
	{ id: 'paint-bucket', label: 'Seau' },
	{ id: 'ipc', label: 'IPC' },
	{ id: 'clipboard', label: 'Presse-p.' },
]

function formatTime(ts: number): string {
	const d = new Date(ts)
	return d.toLocaleTimeString('fr-FR', { hour12: false })
}

function levelColor(entry: DiagnosticLogEntry): string {
	if (entry.level === 'error') return '#e03131'
	if (entry.level === 'warn') return '#f08c00'
	if (entry.level === 'event') return '#2f80ed'
	return '#495057'
}

export function TestModeConsole(props: {
	onClose(): void
	onCopyLogs(text: string): void
}) {
	const { onClose, onCopyLogs } = props
	const logs = useSyncExternalStore(
		subscribeDiagnosticLogs,
		getDiagnosticLogsSnapshot,
		getDiagnosticLogsSnapshot
	)
	const [filter, setFilter] = useState<FilterId>('all')
	const [expandedId, setExpandedId] = useState<number | null>(null)
	const [devToolsStatus, setDevToolsStatus] = useState<string>('')

	const filtered = useMemo(() => {
		return logs.filter((entry) => {
			if (filter === 'all') return true
			if (filter === 'errors') return entry.level === 'error' || entry.level === 'warn'
			return entry.category === filter
		})
	}, [logs, filter])

	const errorCount = useMemo(
		() => logs.filter((l) => l.level === 'error').length,
		[logs]
	)

	const handleToggleDevTools = () => {
		const api = window.electronAPI
		if (api?.toggleDevTools) {
			void api.toggleDevTools().then((res) => {
				setDevToolsStatus(res.open ? 'DevTools ouvert' : 'DevTools fermé')
			}).catch(() => {
				setDevToolsStatus('Impossible de basculer DevTools')
			})
			return
		}
		setDevToolsStatus('DevTools Electron indisponible en mode navigateur (F12).')
	}

	const handleCopy = () => {
		const text = filtered
			.map(
				(e) =>
					`[${formatTime(e.timestamp)}] [${e.level.toUpperCase()}] [${e.category}] ${e.message}${e.detail ? `\n  ${e.detail}` : ''}`
			)
			.join('\n')
		onCopyLogs(text || '(aucun log)')
	}

	return (
		<aside
			aria-label="Console Mode Test"
			style={{
				width: 340,
				minWidth: 280,
				maxWidth: 420,
				height: '100%',
				display: 'flex',
				flexDirection: 'column',
				borderRight: '1px solid var(--tl-color-divider, #dee2e6)',
				background: '#16181d',
				color: '#e9ecef',
				fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
				fontSize: 12,
				boxSizing: 'border-box',
				flexShrink: 0,
				zIndex: 900,
			}}
		>
			{/* En-tête */}
			<div
				style={{
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'space-between',
					gap: 6,
					padding: '8px 10px',
					borderBottom: '1px solid #2b2f38',
					background: '#1c1f26',
				}}
			>
				<div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
					<span
						style={{
							width: 8,
							height: 8,
							borderRadius: '50%',
							background: errorCount > 0 ? '#fa5252' : '#40c057',
							flexShrink: 0,
						}}
					/>
					<span style={{ fontWeight: 700, fontSize: 12 }}>Mode Test · Console</span>
					{errorCount > 0 && (
						<span
							style={{
								fontSize: 10,
								padding: '1px 5px',
								borderRadius: 4,
								background: '#c92a2a',
								color: '#ffffff',
								fontWeight: 600,
							}}
						>
							{errorCount} err.
						</span>
					)}
				</div>

				<button
					type="button"
					onClick={onClose}
					title="Fermer la console Mode Test (Ctrl+Shift+D)"
					style={{
						border: 'none',
						background: 'transparent',
						color: '#adb5bd',
						cursor: 'pointer',
						fontSize: 15,
						lineHeight: 1,
						padding: '2px 5px',
						borderRadius: 4,
					}}
				>
					×
				</button>
			</div>

			{/* Barre d'actions */}
			<div
				style={{
					display: 'flex',
					flexWrap: 'wrap',
					gap: 5,
					padding: '7px 10px',
					borderBottom: '1px solid #2b2f38',
					background: '#1a1d24',
				}}
			>
				<button
					type="button"
					onClick={handleToggleDevTools}
					style={{
						padding: '4px 8px',
						fontSize: 11,
						fontWeight: 600,
						borderRadius: 4,
						border: '1px solid #3b4252',
						background: '#2f80ed',
						color: '#ffffff',
						cursor: 'pointer',
					}}
				>
					DevTools
				</button>
				<button
					type="button"
					onClick={handleCopy}
					style={{
						padding: '4px 8px',
						fontSize: 11,
						borderRadius: 4,
						border: '1px solid #3b4252',
						background: '#252a34',
						color: '#e9ecef',
						cursor: 'pointer',
					}}
				>
					Copier logs
				</button>
				<button
					type="button"
					onClick={clearDiagnosticLogs}
					style={{
						padding: '4px 8px',
						fontSize: 11,
						borderRadius: 4,
						border: '1px solid #3b4252',
						background: '#252a34',
						color: '#e9ecef',
						cursor: 'pointer',
					}}
				>
					Effacer
				</button>
			</div>

			{devToolsStatus && (
				<div
					style={{
						padding: '4px 10px',
						fontSize: 10,
						color: '#91a7ff',
						borderBottom: '1px solid #2b2f38',
					}}
				>
					{devToolsStatus}
				</div>
			)}

			{/* Filtres par catégorie */}
			<div
				style={{
					display: 'flex',
					flexWrap: 'wrap',
					gap: 4,
					padding: '6px 10px',
					borderBottom: '1px solid #2b2f38',
				}}
			>
				{FILTERS.map((f) => {
					const active = filter === f.id
					return (
						<button
							key={f.id}
							type="button"
							onClick={() => setFilter(f.id)}
							style={{
								padding: '2px 7px',
								fontSize: 10,
								borderRadius: 4,
								border: active ? '1px solid #4dabf7' : '1px solid #343a46',
								background: active ? 'rgba(77, 171, 247, 0.2)' : 'transparent',
								color: active ? '#74c0fc' : '#adb5bd',
								cursor: 'pointer',
								fontWeight: active ? 600 : 400,
							}}
						>
							{f.label}
						</button>
					)
				})}
			</div>

			{/* Flux de logs */}
			<div
				style={{
					flex: 1,
					overflowY: 'auto',
					overflowX: 'hidden',
					padding: '6px 8px',
					display: 'flex',
					flexDirection: 'column',
					gap: 4,
					fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
					fontSize: 11,
				}}
			>
				{filtered.length === 0 ? (
					<div style={{ padding: 12, textAlign: 'center', color: '#868e96' }}>
						Aucun événement pour ce filtre.
					</div>
				) : (
					filtered.map((entry) => {
						const expanded = expandedId === entry.id
						const hasDetail = Boolean(entry.detail)
						return (
							<div
								key={entry.id}
								onClick={() => hasDetail && setExpandedId(expanded ? null : entry.id)}
								style={{
									padding: '5px 7px',
									borderRadius: 4,
									background: entry.level === 'error' ? 'rgba(224, 49, 49, 0.14)' : '#1f232b',
									borderLeft: `3px solid ${levelColor(entry)}`,
									cursor: hasDetail ? 'pointer' : 'default',
									wordBreak: 'break-word',
								}}
							>
								<div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
									<span style={{ fontSize: 9, color: '#868e96' }}>{formatTime(entry.timestamp)}</span>
									<span
										style={{
											fontSize: 9,
											padding: '0 4px',
											borderRadius: 3,
											background: '#2b303a',
											color: '#ced4da',
											textTransform: 'uppercase',
										}}
									>
										{entry.category}
									</span>
								</div>
								<div style={{ color: entry.level === 'error' ? '#ffc9c9' : '#e9ecef', lineHeight: 1.35 }}>
									{entry.message}
								</div>
								{expanded && entry.detail && (
									<pre
										style={{
											margin: '5px 0 0',
											padding: 6,
											borderRadius: 3,
											background: '#111317',
											color: '#adb5bd',
											fontSize: 10,
											maxHeight: 160,
											overflow: 'auto',
											whiteSpace: 'pre-wrap',
											wordBreak: 'break-word',
										}}
									>
										{entry.detail}
									</pre>
								)}
							</div>
						)
					})
				)}
			</div>

			{/* Pied de page diagnostic */}
			<div
				style={{
					padding: '5px 10px',
					borderTop: '1px solid #2b2f38',
					fontSize: 10,
					color: '#868e96',
					display: 'flex',
					justifyContent: 'space-between',
				}}
			>
				<span>{window.electronAPI?.isElectron ? 'Electron' : 'Navigateur'}</span>
				<span>{filtered.length} / {logs.length} logs</span>
			</div>
		</aside>
	)
}
