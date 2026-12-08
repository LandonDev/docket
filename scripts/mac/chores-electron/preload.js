// The page's one door to main: the launch's code, labels and state once, and save(change), which merges
// the change into the state file and answers the new state.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

const config = ipcRenderer.sendSync('config')
contextBridge.exposeInMainWorld('chores', {
  config,
  save: (change) => ipcRenderer.invoke('save', change),
})
