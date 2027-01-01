import { useMemo, useState } from 'react'
import { type SvgCleanResult, cleanAndRewriteSvg } from './svgInspector'
import { encodeSvgDataUrl } from './svgRecolor'

export interface PendingSvgImport {
	id: string
	name: string
	source: 'file' | 'drop' | 'paste'
	rawSvg: string
	point?: { x: number; y: number }
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} o`
	return `${(bytes / 1024).toFixed(1)} Ko`
}

const SOURCE_LABELS: Record<PendingSvgImport['source'], string> = {
	file: 'Fichier',
	drop: 'Glisser-déposer',
	paste: 'Coller',
}

export function SvgImportModal(props: {
	item: PendingSvgImport
	queueRemaining: number
	onConfirm(svgText: string, mode: 'cleaned' | 'raw'): void
	onCancel(): void
}) {
	const { item, queueRemaining, onConfirm, onCancel } = props
	const [showCode, setShowCode] = useState(false)
	const [codeTab, setCodeTab] = useState<'after' | 'before'>('after')

	const analysis: SvgCleanResult = useMemo(() => cleanAndRewriteSvg(item.rawSvg), [item.rawSvg])
	const beforePreviewUrl = useMemo(() => encodeSvgDataUrl(item.rawSvg), [item.rawSvg])
	const afterPreviewUrl = useMemo(() => encodeSvgDataUrl(analysis.cleanedSvg), [analysis.cleanedSvg])

	const byteDiff = analysis.beforeBytes - analysis.afterBytes
	const percentDiff =
		analysis.beforeBytes > 0 ? Math.round((byteDiff / analysis.beforeBytes) * 100) : 0

	const checkerboardBg =
		'repeating-conic-gradient(rgba(128,128,128,0.14) 0% 25%, transparent 0% 50%) 0 0 / 14px 14px'

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Inspecteur d'import SVG"
			style={{
				position: 'fixed',
				inset: 0,
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				padding: 20,
				background: 'rgba(0, 0, 0, 0.45)',
				zIndex: 1800,
				fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
			}}
			onPointerDown={(e) => e.stopPropagation()}
		>
			<div
				style={{
					width: '100%',
					maxWidth: 680,
					maxHeight: '90vh',
					display: 'flex',
					flexDirection: 'column',
					gap: 12,
					padding: 18,
					borderRadius: 12,
					background: 'var(--tl-color-panel, #ffffff)',
					color: 'var(--tl-color-text, #1d1d1d)',
					border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
					boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
					overflow: 'hidden',
				}}
			>
				{/* En-tête */}
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
					<div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
						<span style={{ fontWeight: 700, fontSize: 15 }}>Vérifier et réécrire le SVG ?</span>
						<span
							style={{
								fontSize: 10,
								padding: '2px 6px',
								borderRadius: 4,
								background: 'var(--tl-color-muted-1, rgba(128,128,128,0.16))',
								fontWeight: 600,
							}}
						>
							{SOURCE_LABELS[item.source]}
						</span>
						{queueRemaining > 0 && (
							<span style={{ fontSize: 11, opacity: 0.65 }}>+{queueRemaining} en attente</span>
						)}
					</div>
					<span
						style={{
							fontSize: 11,
							opacity: 0.72,
							overflow: 'hidden',
							textOverflow: 'ellipsis',
							whiteSpace: 'nowrap',
							maxWidth: 200,
						}}
					>
						{item.name}
					</span>
				</div>

				{/* Aperçu Avant / Après (rendu via <img> sécurisé sans injection HTML) */}
				<div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
					<div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
						<div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}>
							<span>Avant (original)</span>
							<span style={{ fontFamily: 'monospace', opacity: 0.75 }}>{formatBytes(analysis.beforeBytes)}</span>
						</div>
						<div
							style={{
								height: 150,
								borderRadius: 8,
								border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.28))',
								background: checkerboardBg,
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'center',
								padding: 10,
								overflow: 'hidden',
							}}
						>
							<img
								src={beforePreviewUrl}
								alt="Aperçu SVG original"
								style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
							/>
						</div>
					</div>

					<div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
						<div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}>
							<span>Après (nettoyé)</span>
							<span style={{ fontFamily: 'monospace', color: byteDiff > 0 ? '#2f9e44' : 'inherit', opacity: 0.85 }}>
								{formatBytes(analysis.afterBytes)}
								{percentDiff > 0 ? ` (-${percentDiff}%)` : ''}
							</span>
						</div>
						<div
							style={{
								height: 150,
								borderRadius: 8,
								border: '1px solid var(--tl-color-selected, #2f80ed)',
								background: checkerboardBg,
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'center',
								padding: 10,
								overflow: 'hidden',
							}}
						>
							<img
								src={afterPreviewUrl}
								alt="Aperçu SVG nettoyé"
								style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
							/>
						</div>
					</div>
				</div>

				{/* Statistiques & changements */}
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 6,
						padding: '9px 11px',
						borderRadius: 8,
						background: 'var(--tl-color-muted-2, rgba(128,128,128,0.08))',
						fontSize: 11,
					}}
				>
					<div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontWeight: 600 }}>
						<span>Formes : {analysis.afterAnalysis.drawableCount}</span>
						<span>Groupes &lt;g&gt; : {analysis.afterAnalysis.groupCount}</span>
						<span>Balises : {analysis.afterAnalysis.totalElements}</span>
					</div>

					{analysis.changes.length > 0 ? (
						<div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
							{analysis.changes.map((c, idx) => (
								<span
									key={idx}
									style={{
										fontSize: 10,
										padding: '2px 6px',
										borderRadius: 4,
										background: 'rgba(47, 158, 68, 0.14)',
										color: '#2b8a3e',
										fontWeight: 500,
									}}
								>
									✓ {c}
								</span>
							))}
						</div>
					) : (
						<span style={{ opacity: 0.72 }}>Aucun élément d’éditeur inutile détecté.</span>
					)}

					{analysis.warnings.length > 0 && (
						<div style={{ display: 'flex', flexDirection: 'column', gap: 2, color: '#d9480f', fontSize: 10 }}>
							{analysis.warnings.map((w, idx) => (
								<span key={idx}>⚠ {w}</span>
							))}
						</div>
					)}
				</div>

				{/* Bouton pour inspecter le code brut Avant/Après */}
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
					<button
						type="button"
						onClick={() => setShowCode((v) => !v)}
						style={{
							padding: '4px 8px',
							fontSize: 11,
							borderRadius: 5,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.3))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						{showCode ? 'Masquer le code SVG' : 'Voir le diff / code SVG'}
					</button>
					{showCode && (
						<div style={{ display: 'inline-flex', gap: 4 }}>
							<button
								type="button"
								onClick={() => setCodeTab('after')}
								style={{
									padding: '3px 8px',
									fontSize: 10,
									borderRadius: 4,
									border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.3))',
									background: codeTab === 'after' ? '#2f80ed' : 'transparent',
									color: codeTab === 'after' ? '#fff' : 'inherit',
									cursor: 'pointer',
								}}
							>
								Après
							</button>
							<button
								type="button"
								onClick={() => setCodeTab('before')}
								style={{
									padding: '3px 8px',
									fontSize: 10,
									borderRadius: 4,
									border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.3))',
									background: codeTab === 'before' ? '#2f80ed' : 'transparent',
									color: codeTab === 'before' ? '#fff' : 'inherit',
									cursor: 'pointer',
								}}
							>
								Avant
							</button>
						</div>
					)}
				</div>

				{showCode && (
					<pre
						style={{
							margin: 0,
							padding: 10,
							borderRadius: 6,
							background: '#16181d',
							color: '#e9ecef',
							fontSize: 10,
							lineHeight: 1.4,
							maxHeight: 180,
							overflow: 'auto',
							whiteSpace: 'pre-wrap',
							wordBreak: 'break-word',
						}}
					>
						{codeTab === 'after' ? analysis.cleanedSvg : item.rawSvg}
					</pre>
				)}

				{/* Actions */}
				<div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
					<button
						type="button"
						onClick={onCancel}
						style={{
							padding: '7px 14px',
							fontSize: 12,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
							background: 'transparent',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						Annuler
					</button>
					<button
						type="button"
						onClick={() => onConfirm(item.rawSvg, 'raw')}
						style={{
							padding: '7px 14px',
							fontSize: 12,
							fontWeight: 500,
							borderRadius: 6,
							border: '1px solid var(--tl-color-divider, rgba(128,128,128,0.35))',
							background: 'var(--tl-color-muted-1, rgba(128,128,128,0.1))',
							color: 'inherit',
							cursor: 'pointer',
						}}
					>
						Importer tel quel
					</button>
					<button
						type="button"
						disabled={!analysis.beforeAnalysis.valid}
						onClick={() => onConfirm(analysis.cleanedSvg, 'cleaned')}
						style={{
							padding: '7px 14px',
							fontSize: 12,
							fontWeight: 600,
							borderRadius: 6,
							border: 'none',
							background: analysis.beforeAnalysis.valid ? '#2f80ed' : '#868e96',
							color: '#ffffff',
							cursor: analysis.beforeAnalysis.valid ? 'pointer' : 'not-allowed',
						}}
					>
						Nettoyer et importer
					</button>
				</div>
			</div>
		</div>
	)
}
