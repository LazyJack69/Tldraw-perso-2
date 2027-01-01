const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
	isElectron: true,
	openNewWindow: (sessionId) => ipcRenderer.invoke('window:open-new', sessionId),
	openTldrFile: () => ipcRenderer.invoke('file:open-tldr'),
	saveTldrFile: (payload) => ipcRenderer.invoke('file:save-tldr', payload),
	writeClipboardText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
	toggleDevTools: () => ipcRenderer.invoke('devtools:toggle'),
	getRuntimeInfo: () => ipcRenderer.invoke('app:get-runtime-info'),
})
