export interface LibraryIcon {
	id: string
	label: string
	viewBox: string
	svg: string
}

/**
 * Built-in static SVG icon library.
 * Bundled directly by Vite into JS so packaged Electron portable builds (`asar: true` / `file://`)
 * never depend on external file paths or runtime disk reads.
 * Keep each SVG minimal: only `viewBox` and drawable shapes with explicit `fill`/`stroke` attributes.
 */
export const ICON_LIBRARY: LibraryIcon[] = [
	{
		id: 'badge-star',
		label: 'Étoile & cercle',
		viewBox: '0 0 100 100',
		svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
	<circle cx="50" cy="50" r="42" fill="#E7F5FF" stroke="#1971C2" stroke-width="4" />
	<path d="M50 20 L58.8 39.2 L79.8 41.6 L64.1 55.9 L68.4 76.7 L50 66.2 L31.6 76.7 L35.9 55.9 L20.2 41.6 L41.2 39.2 Z" fill="#FFD43B" stroke="#E67700" stroke-width="3" stroke-linejoin="round" />
</svg>`,
	},
	{
		id: 'infinity-dot',
		label: 'Infini & point',
		viewBox: '0 0 120 80',
		svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">
	<path d="M35 22 C18 22 10 32 10 42 C10 52 18 62 35 62 C50 62 56 50 60 42 C64 34 70 22 85 22 C102 22 110 32 110 42 C110 52 102 62 85 62 C70 62 64 50 60 42 C56 34 50 22 35 22 Z" fill="none" stroke="#1D1D1D" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
	<circle cx="60" cy="14" r="6" fill="#E03131" stroke="none" />
</svg>`,
	},
]
