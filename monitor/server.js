import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { selectedMode } from '../server/modes.js'
import { time, dateRange } from '../src/time.js'
import ExcelJS from 'exceljs'

// No control server, GPIO, serial port, sessions or supplier database access.
export function openMonitor(path, login) {
  if (!login?.trim()) throw Error('缺少 Tailscale 登入名稱')
  const db = new DatabaseSync(path, { readOnly:true })
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=300')
  const assets = new Map(['index.html','screen.js','screen.css'].map((name,i) =>
    [i ? '/'+name : '/', [['text/html','text/javascript','text/css'][i],readFileSync(new URL(name,import.meta.url))]]))
  const latest = db.prepare('SELECT * FROM dual_samples ORDER BY ts DESC LIMIT 1')
  const alarms = db.prepare("SELECT ts,message FROM events WHERE level='alarm' ORDER BY id DESC LIMIT 8")
  const mass=db.prepare('PRAGMA table_xinfo(completed_batches)').all().some(f=>f.name==='weight_kg')
    ? 'density,weight_kg' : 'NULL AS density,NULL AS weight_kg'
  const history = db.prepare(`SELECT direction,station,partner_name,before_l,started,liters,${mass},reached,after_l
    FROM completed_batches WHERE reached BETWEEN ? AND ? AND (?='all' OR direction=?)
    ORDER BY reached DESC,id DESC LIMIT 500`)
  const server = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    function send(status,data,type='text/plain; charset=utf-8') {
      res.writeHead(status,{'Content-Type':type})
      res.end(data)
    }
    const json = value => send(200,JSON.stringify(value),'application/json')
    if (req.headers['tailscale-user-login'] !== login || req.headers['sec-fetch-site']==='cross-site' && req.url!=='/')
      return send(403,'僅限指定 Tailscale 帳號')
    if (req.method!=='GET' || req.headers.upgrade) return send(405,'唯讀監控')
    const [route,query] = req.url.split('?')
    try {
      if (assets.has(route)) {
        const [type,data]=assets.get(route)
        return send(200,data,type)
      }
      if (route==='/live') {
        const row=latest.get()
        const age=Date.now()-row?.ts
        return json({production:path==='data/production.sqlite',sample:age>=0 && age<5000 ? row : null,last:row?.ts,alarms:alarms.all()})
      }
      if (!['/batches','/batches.xlsx'].includes(route)) return send(404,'找不到頁面')
      const q=new URLSearchParams(query)
      const dir=q.get('direction') || 'all'
      if (!['all','inbound','outbound'].includes(dir)) return send(400,'方向錯誤')
      let range
      try { range=dateRange(q.get('from'),q.get('to')) } catch(e) { return send(400,e.message) }
      const rows=history.all(Number(range.get('from')), Number(range.get('to') ?? Date.now()),dir,dir)
        .map(r=>[r.direction==='inbound'?'進料':'卸料',r.station,r.partner_name||'未選擇',r.before_l,time(r.started),r.liters,r.density,r.weight_kg,time(r.reached),r.after_l])
      if (route==='/batches') return json(rows)
      const workbook=new ExcelJS.Workbook()
      const sheet=workbook.addWorksheet('達標批次')
      sheet.addRow(['方向','站號','廠商','開始前累計 L','開始時間','本次量 L','流體密度 kg/L','重量 kg','達標時間','達標後累計 L'])
      sheet.addRows(rows)
      sheet.getColumn(7).numFmt='0.000'
      sheet.columns.forEach((c,i)=>c.width=[10,8,28,20,24,16,20,16,24,20][i])
      const data=await workbook.xlsx.writeBuffer()
      res.setHeader('Content-Disposition','attachment; filename="NaOH-batches.xlsx"')
      send(200,Buffer.from(data),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    } catch { send(503,'暫時無法讀取資料') }
  })
  server.on('upgrade',(_,socket)=>socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'))
  server.on('close',()=>db.close())
  return server
}
if (import.meta.main) {
  const mode=selectedMode('data/active-mode')
  openMonitor('data/'+mode+'.sqlite',process.env.MONITOR_LOGIN).listen(3310,'127.0.0.1')
  // systemd reopens the correct read-only database after a backend mode change.
  setInterval(()=>{ if(selectedMode('data/active-mode')!==mode) process.exit(0) },1000).unref()
}
