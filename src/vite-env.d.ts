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
