import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
	children: ReactNode
}

interface ErrorBoundaryState {
	error: Error | null
	componentStack: string | null
	copied: boolean
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
	state: ErrorBoundaryState = {
		error: null,
		componentStack: null,
		copied: false,
	}

	static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
		return { error }
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error('[ErrorBoundary] Uncaught render error:', error, info.componentStack)
		this.setState({ componentStack: info.componentStack ?? null })
	}

	private handleCopy = async () => {
		const { error, componentStack } = this.state
		const report = [
			`Error: ${error?.name ?? 'Error'}: ${error?.message ?? 'Unknown error'}`,
			error?.stack ? `\nStack:\n${error.stack}` : '',
			componentStack ? `\nComponent Stack:${componentStack}` : '',
		]
			.filter(Boolean)
			.join('\n')

		try {
			if (window.electronAPI?.writeClipboardText) {
				await window.electronAPI.writeClipboardText(report)
			} else if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(report)
			}
			this.setState({ copied: true })
			setTimeout(() => this.setState({ copied: false }), 2000)
		} catch {
			// Ignore clipboard failures inside error fallback
		}
	}

	private handleReload = () => {
		window.location.reload()
	}

	render() {
		const { error, componentStack, copied } = this.state
		if (!error) return this.props.children

		return (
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
				}}
			>
				<div
					style={{
						width: '100%',
						maxWidth: 680,
						maxHeight: '90vh',
						display: 'flex',
						flexDirection: 'column',
						gap: 12,
						padding: 20,
						borderRadius: 10,
						background: '#ffffff',
						border: '1px solid #e0e3e7',
						boxShadow: '0 8px 30px rgba(0, 0, 0, 0.08)',
						overflow: 'hidden',
					}}
				>
					<h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#c92a2a' }}>
						Application error
					</h1>
					<p style={{ margin: 0, fontSize: 13, color: '#495057', lineHeight: 1.5 }}>
						{error.name}: {error.message}
					</p>
					<pre
						style={{
							margin: 0,
							padding: 12,
							borderRadius: 6,
							background: '#f1f3f5',
							border: '1px solid #dee2e6',
							fontSize: 11,
							lineHeight: 1.45,
							overflow: 'auto',
							maxHeight: 280,
							whiteSpace: 'pre-wrap',
							wordBreak: 'break-word',
						}}
					>
						{[error.stack, componentStack ? `Component Stack:${componentStack}` : '']
							.filter(Boolean)
							.join('\n\n')}
					</pre>
					<div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
						<button
							type="button"
							onClick={() => void this.handleCopy()}
							style={{
								padding: '7px 14px',
								fontSize: 12,
								fontWeight: 500,
								borderRadius: 6,
								border: '1px solid #ced4da',
								background: '#ffffff',
								color: '#1d1d1d',
								cursor: 'pointer',
							}}
						>
							{copied ? 'Copied' : 'Copy error'}
						</button>
						<button
							type="button"
							onClick={this.handleReload}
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
		)
	}
}
