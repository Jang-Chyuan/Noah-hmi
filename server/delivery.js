import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gmail } from './gmail.js'
import { randomUUID } from 'node:crypto'
import { time } from '../src/time.js'

const root = join(homedir(), '.config', 'noah-hmi')
const config = join(root,'drive.conf')
const binary = join(homedir(),'.local','bin','rclone')
let linking = null, linkError = '', sending = false

export function driveRoutes(app) {
  function status() {
    return {linked:existsSync(config), waiting:!!linking, url:linking?.url, error:linkError}
  }
  app.get('/api/drive',(_,res)=>res.json(status()))
  app.post('/api/drive/connect',(_,res)=>{
    if (linking) return res.json(status())
    if (!existsSync(binary)) return res.status(503).json({error:'找不到 rclone，請檢查 Pi 安裝。'})
    mkdirSync(root,{recursive:true,mode:0o700})
    const pending=join(root,'pending-'+randomUUID()+'.conf')
    const env={...process.env,BROWSER:'/bin/true'}
    delete env.DISPLAY
    delete env.WAYLAND_DISPLAY
    const worker=spawn(binary,['config','create','--config',pending,'noah','drive',
      'scope','drive.file','config_is_local','true','config_auth_no_browser','true'],
      {env,stdio:['ignore','ignore','pipe'],timeout:180000})
    linkError=''
    linking={worker,url:''}
    let tail=''
    worker.stderr.on('data',chunk=>{
      tail=(tail+chunk.toString()).slice(-2048)
      const match=tail.match(/http:\/\/127\.0\.0\.1:53682\/auth\?state=[A-Za-z0-9_%=-]+(?=\s)/)
      if(match && linking?.worker===worker) linking.url=match[0]
    })
    worker.on('error',()=>{linkError='無法啟動 Google 授權'})
    worker.on('close',code=>{
      try {
        if (code!==0) throw Error()
        renameSync(pending, config)
      } catch {
        linkError='Google 授權未完成或逾時，請重新連結。'
        rmSync(pending,{force:true})
      }
      linking=null
    })
    res.json(status())
  })
}

function pipe(binary,args,data) {
  return new Promise(resolve=>{
    const worker=spawn(binary,args,{stdio:['pipe','ignore','ignore'],timeout:90000})
    worker.on('error',()=>resolve(-1))
    worker.stdin.on('error',()=>{})
    worker.on('close',code=>resolve(code))
    worker.stdin.end(data)
  })
}

// Only server-generated reports can be delivered. No client-supplied file or path.
export async function deliver(req,res,report,bytes) {
  if(req.method==='GET') return res.attachment(report+'.xlsx').send(bytes)
  const {destination,sender,recipient}=req.body??{}
  if(sending) return res.status(409).json({error:'另一份報表正在傳送，請稍候。'})
  const filename=report+'-'+time(Date.now()).replace(/[/ :]/g,'')+'-'+randomUUID().slice(0,8)+'.xlsx'
  sending=true
  try {
    if(destination==='gmail') {
      try { await gmail.send(recipient,sender,filename,bytes) }
      catch(e) {return res.status(502).json({error:e.publicMessage || '無法確認寄送結果，請先查看 Gmail 寄件備份。'})}
      return res.json({message:'Gmail 已接受寄送至 '+recipient+' 的郵件。'})
    }
    if(destination==='drive') {
      if(!existsSync(config)) return res.status(409).json({error:'請先連結 Google 雲端硬碟。'})
      const code=await pipe(binary,['rcat','--config',config,'--retries','1','noah:NaOH/'+filename],bytes)
      if(code!==0) return res.status(502).json({error:'無法確認上傳結果，請檢查雲端硬碟 NaOH 資料夾、網路或重新授權。'})
      return res.json({message:'已上傳到 Google 雲端硬碟 NaOH/'+filename})
    }
    return res.status(400).json({error:'請選擇匯出位置。'})
  } finally { sending=false }
}
