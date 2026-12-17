import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const scope = 'https://www.googleapis.com/auth/gmail.send'
const tokenURL = 'https://oauth2.googleapis.com/token'
const random = () => randomBytes(32).toString('base64url')
const validEmail = s => typeof s==='string' && s.length<=254 &&
  /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(s)
const fail = message => Object.assign(new Error(message),{publicMessage:message})

function attachment(sender,recipient,filename,bytes) {
  const boundary = 'NaOH_'+random()
  const title = Buffer.from('NaOH 輸送紀錄').toString('base64')
  return Buffer.from([
    'From: '+sender, 'To: '+recipient, 'Subject: =?UTF-8?B?'+title+'?=',
    'Date: '+new Date().toUTCString(), 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="'+boundary+'"','',
    '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    Buffer.from('附件為 NaOH 輸送系統匯出的 Excel 紀錄。').toString('base64'),
    '--'+boundary,'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition: attachment; filename="'+filename+'"','Content-Transfer-Encoding: base64','',
    bytes.toString('base64').match(/.{1,76}/g).join('\r\n'),'--'+boundary+'--',''
  ].join('\r\n')).toString('base64url')
}

export function createGmail(root=join(homedir(),'.config','noah-hmi'), http=fetch) {
  const file=join(root,'gmail-oauth.json')
  let account=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
  let pending=null, issue='', active=false
  function store(data) {
    mkdirSync(root,{recursive:true,mode:0o700})
    const tmp=file+'.'+random()
    writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600})
    renameSync(tmp,file)
    account=data
  }
  function status(session) {
    return {configured:!!account,email:account?.email || '',waiting:!!pending,
      url:pending?.session===session?pending.url:null,error:issue}
  }
  function cancel(session,reason='') {
    if (!pending || session!==pending.session) return
    clearTimeout(pending.timer)
    pending.server.close()
    pending=null
    issue=reason
  }
  async function google(url, options, timeout=20000) {
    const r=await http(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeout)})
    const body=await r.json().catch(()=>({}))
    if (!r.ok) {
      if (body.error==='invalid_grant' || r.status===401) throw fail('授權已失效，請解除連結後重新授權。')
      if (body.error==='invalid_client') throw fail('Google 用戶端無效，請重新匯入電腦版 JSON。')
      if (r.status===403) throw fail('Google 拒絕存取，請確認已啟用 Gmail API 並允許寄件。')
      throw fail('Google 請求失敗（'+r.status+'），請檢查帳號與授權。')
    }
    return body
  }
  function tokens(grant) {
    return google(tokenURL,{method:'POST',body:new URLSearchParams({...account.client,...grant})})
  }
  async function connect(session) {
    if (!account || account.email || pending || active) throw fail('請確認用戶端設定與連結狀態。')
    issue=''
    const verifier=random(), state=random()
    const flow={session}
    const server=flow.server=createServer(async(req,res)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('Referrer-Policy','no-referrer')
      res.setHeader('Content-Type','text/plain; charset=utf-8')
      if (req.method!=='GET' || req.headers.host!==flow.host || !req.url.startsWith('/?')) {
        res.writeHead(404).end(); return
      }
      const params=new URL(req.url,flow.redirect).searchParams
      if (pending!==flow || flow.used || params.get('state')!==state) {
        res.writeHead(400).end('授權狀態不符，請返回 HMI 重新連結。'); return
      }
      flow.used=true
      try {
        const code=params.get('code')
        if (!code) throw fail('未同意授權，未連結 Gmail。')
        const grant=await tokens({code,code_verifier:verifier,redirect_uri:flow.redirect,grant_type:'authorization_code'})
        if (!grant.refresh_token || !grant.access_token || !grant.scope?.split(' ').includes(scope))
          throw fail('缺少寄件或離線授權，請重新連結並同意寄送郵件。')
        const profile=await google('https://www.googleapis.com/oauth2/v2/userinfo',
          {headers:{Authorization:'Bearer '+grant.access_token}})
        if (!validEmail(profile.email) || !profile.verified_email) throw fail('無法確認 Google 寄件帳號。')
        if (pending!==flow) throw fail('本次授權已取消或逾時。')
        store({client:account.client,email:profile.email,refresh:grant.refresh_token})
        cancel(session)
        res.end('Gmail 已連結。請關閉此分頁並返回 NaOH 輸送系統。')
      } catch(e) {
        const message=e.publicMessage || 'Gmail 授權失敗，請檢查網路及 Google 設定。'
        if (pending===flow) cancel(session,message)
        res.writeHead(400).end(message)
      }
    })
    pending=flow
    flow.timer=setTimeout(()=>cancel(session,'授權逾時，請重新連結。'),300000).unref()
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.listen(0,'127.0.0.1',resolve)
    }).catch(()=>{cancel(session); throw fail('無法開啟本機授權回呼。')})
    flow.host='127.0.0.1:'+server.address().port
    flow.redirect='http://'+flow.host+'/'
    flow.url='https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({
      client_id:account.client.client_id,redirect_uri:flow.redirect,response_type:'code',state,
      scope:scope+' https://www.googleapis.com/auth/userinfo.email',access_type:'offline',
      prompt:'consent select_account',code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')
    })
  }
  function mount(app,auth) {
    app.get('/api/gmail',(req,res)=>res.json(status(auth.authenticated(req))))
    app.post('/api/gmail/:action',async(req,res)=>{
      const session=auth.authenticated(req)
      try {
        switch(req.params.action) {
          case 'import': {
            if (active || pending || account?.email) throw fail('請先取消授權流程或解除目前連結。')
            const {client_id,client_secret}=req.body?.installed ?? {}
            if (typeof client_id!=='string' || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client_id) ||
                typeof client_secret!=='string' || !/^[\w-]{8,256}$/.test(client_secret))
              throw fail('請選擇 Google Cloud 電腦版應用程式的 OAuth 用戶端 JSON。')
            store({client:{client_id,client_secret}})
            issue=''
            break
          }
          case 'connect': await connect(session); break
          case 'cancel': cancel(session); break
          case 'disconnect': {
            if(active || pending || !account?.refresh) throw fail('請稍後再解除連結。')
            active=true
            try {
              const r=await http('https://oauth2.googleapis.com/revoke',{method:'POST',redirect:'error',
                body:new URLSearchParams({token:account.refresh}),signal:AbortSignal.timeout(15000)})
              if(!r.ok && !(r.status===400 && (await r.json()).error==='invalid_token'))
                throw fail('Google 未確認撤銷，請稍後再試。')
              store({client:account.client})
              issue=''
            } finally {active=false}
            break
          }
          default: return res.sendStatus(404)
        }
        res.json(status(session))
      } catch(e) {res.status(400).json({error:e.publicMessage || '連結設定失敗，請檢查網路或本機儲存。'})}
    })
  }
  async function send(recipient,expectedSender,filename,bytes) {
    if (!validEmail(recipient)) throw fail('請輸入有效的收件 Email。')
    if (!account?.refresh || !account.email || expectedSender!==account.email || active)
      throw fail('請確認已連結的 Gmail 寄件帳號後再試。')
    active=true
    try {
      const grant=await tokens({refresh_token:account.refresh,grant_type:'refresh_token'})
      if(!grant.access_token) throw fail('無法取得寄件權限。')
      if(grant.refresh_token) store({...account,refresh:grant.refresh_token})
      const raw=attachment(account.email,recipient,filename,bytes)
      const result=await google('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
        method:'POST',headers:{Authorization:'Bearer '+grant.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({raw})
      },60000)
      if(!result.id) throw fail('無法確認結果，請先查看 Gmail 寄件備份。')
    } finally {active=false}
  }
  return {mount,cancel,send,close:()=>cancel(pending?.session)}
}

export const gmail=createGmail()
