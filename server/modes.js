import {readFileSync,writeFileSync,renameSync} from 'node:fs'

export const modes = ['q485-relay','production']
export function selectedMode(path) {
  let value
  try { value=readFileSync(path,'utf8').trim() }
  catch (e) { if(e.code==='ENOENT') return modes[0]; throw e }
  if(!modes.includes(value)) throw Error('運作模式檔案無效')
  return value
}
export function saveMode(path, mode, state) {
  if(!modes.includes(mode)) throw Error('不支援的運作模式')
  if(state.pump!==false || !state.gpioOk || state.dual?.busy ||
     ['running','stopped'].includes(state.batch?.status) ||
     state.dual?.lanes.some(l=>l.running || l.limit!==null || l.local || (l.done>0 && l.done<l.target)))
    throw Error('兩路停止並結束暫停批次後才可儲存模式')
  writeFileSync(path+'.tmp', mode+'\n', {mode:0o600})
  renameSync(path+'.tmp',path)
}
