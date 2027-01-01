import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { installDiagnosticInterceptors } from './debugLogger.ts'
import './index.css'

installDiagnosticInterceptors()

// Ignore benign Chromium ResizeObserver loop notifications emitted by tldraw's layout observers,
// and log all other unhandled errors/rejections clearly for diagnostics.
window.addEventListener(
	'error',
	(event) => {
		if (
			event.message === 'ResizeObserver loop completed with undelivered notifications.' ||
			event.message === 'ResizeObserver loop limit exceeded'
		) {
			event.stopImmediatePropagation()
			event.preventDefault()
			return
		}
		console.error('[Renderer Uncaught Error]', event.message, event.error ?? `${event.filename}:${event.lineno}:${event.colno}`)
	},
	true
)

window.addEventListener('unhandledrejection', (event) => {
	console.error('[Renderer Unhandled Rejection]', event.reason)
})

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
	<React.StrictMode>
		<ErrorBoundary>
			<App />
		</ErrorBoundary>
	</React.StrictMode>
)
