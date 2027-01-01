/// <reference types="vite/client" />

declare module 'svgpath' {
	interface SvgPath {
		abs(): this
		unshort(): this
		unarc(): this
		round(precision: number): this
		matrix(m: number[]): this
		translate(x: number, y?: number): this
		scale(sx: number, sy?: number): this
		rotate(angle: number, rx?: number, ry?: number): this
		skewX(degrees: number): this
		skewY(degrees: number): this
		toString(): string
	}

	function svgpath(path: string): SvgPath
	export default svgpath
}

interface ElectronOpenTldrResult {
	canceled: boolean
	filePath?: string
	fileName?: string
	content?: string
	error?: string
}

interface ElectronSaveTldrPayload {
	filePath?: string | null
	suggestedName?: string
	content: string
	forceSaveAs?: boolean
}

interface ElectronSaveTldrResult {
	canceled: boolean
	filePath?: string
	fileName?: string
	error?: string
}

interface ElectronRuntimeInfo {
	isPackaged: boolean
	testMode: boolean
	origin: string | null
	platform: string
	version: string
}

interface ElectronAPI {
	isElectron: boolean
	openNewWindow(sessionId?: string): Promise<{ ok: boolean; sessionId: string }>
	openTldrFile(): Promise<ElectronOpenTldrResult>
	saveTldrFile(payload: ElectronSaveTldrPayload): Promise<ElectronSaveTldrResult>
	writeClipboardText(text: string): Promise<boolean>
	toggleDevTools(): Promise<{ open: boolean }>
	getRuntimeInfo(): Promise<ElectronRuntimeInfo>
}

interface Window {
	electronAPI?: ElectronAPI
}
