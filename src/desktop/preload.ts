import { contextBridge, ipcRenderer,webUtils } from 'electron'
import type { Bridge } from '../shared/model'
const api: Bridge = {
  call: (method, ...args) =>
    ipcRenderer.invoke('workspace:request', method, args[0]).then((res) => {
      if (!res.ok) throw Error(res.error)
      return res.data
    }),
  async dropMaterial(file){
    const path=webUtils.getPathForFile(file)
    if(!path)throw Error('请拖入磁盘上的资料。')
    const res=await ipcRenderer.invoke('workspace:material-drop',path)
    if(!res.ok)throw Error(res.error)
    return res.data
  },
  listen(callback) {
    const update = (_event: unknown, id: string) => callback(id)
    ipcRenderer.on('workspace:update', update)
    return () => ipcRenderer.removeListener('workspace:update', update)
  },
}
contextBridge.exposeInMainWorld('workspace', api)
