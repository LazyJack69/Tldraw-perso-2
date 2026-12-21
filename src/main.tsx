import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Ignore benign Chromium ResizeObserver loop notifications emitted by tldraw's layout observers
window.addEventListener(
	'error',
	(event) => {
		if (
			event.message === 'ResizeObserver loop completed with undelivered notifications.' ||
			event.message === 'ResizeObserver loop limit exceeded'
		) {
			event.stopImmediatePropagation()
			event.preventDefault()
		}
	},
	true
)

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
	<React.StrictMode>
		<App />
	</React.StrictMode>
)
