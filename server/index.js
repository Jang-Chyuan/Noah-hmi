import {finishedBatch} from './finished.js'
import {densityLocked,densityRequirement} from '../src/density.js'
import {densitySamples,densitySetting,resetBatch} from './density.js'
import { batchRequirement } from '../src/partner.js'
import {detector} from './port2.js'
import { productionMeter, productionStations } from './production.js'
import { selectedMode, saveMode } from './modes.js'
import { gmail } from './gmail.js'
import { deliver, driveRoutes } from './delivery.js'
import { completedBatches } from './completed.js'
import { installSuppliers } from './suppliers.js'
import { createDual } from './dual.js'
import { openDemo } from './demo.js'
import { readQ485, commandMotor, stoppedReading } from './q485.js'
import express from 'express'
import ExcelJS from 'exceljs'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { WebSocketServer } from 'ws'
import { createAuth, readAdmin } from './auth.js'
import { makeMeter, makeRelay } from './hardware.js'

let admin
try {
  admin = readAdmin()
} catch (error) {
  if (error.code === 'ENOENT') throw new Error('請先執行 npm run setup-admin -- admin 建立管理者帳號')
  throw error
}

const configPath = process.env.HMI_CONFIG || 'config.local.json'
if (process.env.HMI_CONFIG && !existsSync(configPath)) throw new Error('找不到 HMI_CONFIG')
const config = JSON.parse(readFileSync(existsSync(configPath) ? configPath : 'config.example.json', 'utf8'))
if (!['simulation', 'hardware', 'q485', 'q485-relay', 'production'].includes(config.mode)) throw new Error('無效的 mode')
const production = config.mode === 'production'
const modePath = resolve('data/operation-mode')
if (production && (process.env.HMI_REAL_METERS !== 'confirmed' || selectedMode(modePath) !== 'production'))
  throw Error('請使用正式模式啟動程序並確認實表接線')
const relayTest = config.mode === 'q485-relay'
const linked = config.mode === 'q485' || relayTest || production
const simulation = config.mode !== 'hardware' && !relayTest && !production
const internalMeter = config.mode === 'simulation'
const { serial, gpio } = config
const outboundPath=resolve('data/port2-outbound.json')
let outbound=existsSync(outboundPath) ? JSON.parse(readFileSync(outboundPath,'utf8')) : null
if(production && outbound){
  serial.outboundId=outbound.id
  serial.outboundCounter=outbound.counter
}
const hardwareDirection = production ? 'bidirectional' : config.hardwareDirection ?? 'inbound'
const directionNames = { inbound: '運輸車 → 儲存槽', outbound: '儲存槽 → 運輸車' }
if (!production && (typeof hardwareDirection !== 'string' || !Object.hasOwn(directionNames, hardwareDirection))) {
  throw new Error('無效的硬體輸送方向')
}
if (relayTest || production) {
  if (gpio?.chip !== '/dev/gpiochip0' || gpio.inbound !== 17 || gpio.outbound !== 27 || gpio.activeLow !== false) {
    throw new Error('繼電器模式限 GPIO17 / GPIO27，高電位吸合')
  }
} else if (!simulation) {
  if (!serial?.flow || !serial.total || !serial.path?.startsWith('/dev/') || !Number.isInteger(serial.slaveId) ||
      serial.slaveId < 1 || serial.slaveId > 247 || !Number.isInteger(serial.baudRate) ||
      serial.baudRate < 1 || !['none', 'even', 'odd'].includes(serial.parity) ||
      ![1, 2].includes(serial.stopBits)) throw new Error('請設定實際的 Modbus 串列參數與即時／累積流量暫存器')
  for (const register of [serial.flow, serial.total, serial.conductivity].filter(Boolean)) {
    if (!Number.isInteger(register.address) || register.address < 0 ||
        !['uint16', 'int16', 'uint32', 'int32', 'float32'].includes(register.type) ||
        register.address + (register.type.endsWith('32') ? 2 : 1) > 65536 ||
        !['holding', 'input'].includes(register.table) ||
        !['high-first', 'low-first'].includes(register.wordOrder ?? 'high-first') ||
        !Number.isFinite(register.scale ?? 1)) throw new Error('無效的 Modbus 暫存器設定')
  }
  if (!/^\/dev\/gpiochip\d+$/.test(gpio?.chip) || !Number.isInteger(gpio.line) ||
      gpio.line < 0 || typeof gpio.activeLow !== 'boolean') throw new Error('請設定實際的 GPIO 晶片、線路與繼電器極性')
}

const databasePath = resolve(process.env.HMI_DB || `data/${config.mode}.sqlite`)
mkdirSync(dirname(databasePath), { recursive: true })
const db = new DatabaseSync(databasePath)
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples (
    ts INTEGER PRIMARY KEY, flow REAL, total REAL, conductivity REAL, pump INTEGER
  );
  CREATE TABLE IF NOT EXISTS dual_samples (
    ts INTEGER PRIMARY KEY, flow2 REAL, meter2 INTEGER, ec2 REAL, run2 INTEGER,
    flow3 REAL, meter3 INTEGER, ec3 REAL, run3 INTEGER
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, ts INTEGER, level TEXT, message TEXT
  );
`)
const {single:addSample,dual:addDual}=densitySamples(db)
const densityConfig=densitySetting(db)
const finished=finishedBatch(db)
const selectDual = db.prepare('SELECT * FROM dual_samples WHERE ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT ?')
const addEvent = db.prepare('INSERT INTO events (ts, level, message) VALUES (?, ?, ?)')
const selectSamples = db.prepare('SELECT * FROM samples WHERE ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT ?')

const port = Number(process.env.PORT || 3000)
const origin = `http://127.0.0.1:${port}`
const app = express()
const server = createServer(app)
const wss = new WebSocketServer({ noServer: true })
const state = { density:densityConfig.read(), stations:production?productionStations(serial):undefined, ts: Date.now(), simulation, linked, relayTest, production, hardwareDirection, flow: null, total: null, conductivity: null,
  pump: false, meterOk: false, gpioOk: simulation, storageOk: true, batch: finished.read(), simulatedRate: internalMeter ? 58.333 : null }
const completed = completedBatches(db)
function saveCompleted(batch) {
  try {
    completed.save(batch)
    state.completedVersion = (state.completedVersion ?? 0) + 1
    state.completedError = ''
  } catch (error) {
    state.completedError = '達標批次寫入失敗，請檢查儲存空間'
    record('alarm', state.completedError)
    console.error(error.message)
  }
}
let singleStart
let owner
let startedOutput
let baseline
let lastTotal
let relay
const dual = linked ? createDual(state, async (enabled, command) => {
  if (relayTest || production) await relay.set(enabled, command)
}, record, undefined, saveCompleted, lane=>resetBatch(db,state,densityConfig,finished,lane)) : null
let demo
let queue = Promise.resolve()
let closing = false
let timer
let sampling
const serialize = task => {
  const result = queue.then(task)
  queue = result.catch(() => {})
  return result
}
function publish() {
  demo?.update()
  const message = JSON.stringify(state)
  for (const client of wss.clients) if (client.readyState === 1) client.send(message)
}
function record(level, message) {
  try {
    addEvent.run(Date.now(), level, message)
  } catch (error) {
    state.storageOk = false
    console.error(error)
  }
}
function relayFailed() {
  dual?.clear('GPIO 狀態未知')
  if (relayTest) {
    owner = null
    demo?.cancel()
    try { commandMotor(null) } catch (error) { console.error(error.message) }
  }
  if (state.gpioOk) record('alarm', 'GPIO 控制中斷，輸出狀態未知')
  state.gpioOk = false
  state.pump = null
  if (state.batch?.status === 'running') state.batch.status = 'fault'
  publish()
}

async function setPump(enabled, run) {
  if (!state.gpioOk) throw new Error('GPIO 無法控制，請檢查輸出')
  if (!simulation) await relay.set(enabled, run?.direction)
  if (!enabled) owner = null
  if (linked && !production) {
    try { commandMotor(enabled ? run : null) }
    catch (error) {
      if (relayTest && enabled) await relay.set(false)
      state.pump = false
      if (state.batch?.status === 'running') state.batch.status = 'fault'
      throw error
    }
  }
  if (enabled) startedOutput = performance.now()
  state.pump = enabled
}

async function endBatch(status, message) {
  if (state.dual?.busy) return dual.halt('all')
  singleStart = null
  demo?.cancel()
  await setPump(false)
  if (linked && status === 'stopped' && state.batch?.status === 'running') {
    try {
      const final = await stoppedReading()
      if (final.panel !== state.panel || final.total < lastTotal) throw new Error('累積異常')
      Object.assign(state, final)
      state.batch.liters = final.total - baseline
    } catch {
      Object.assign(state, { meterOk: false, flow: null, total: null, conductivity: null })
      status = 'fault'
      message = '停止時無法確認流量計讀值'
    }
  }
  if (state.batch?.status === 'running') {
    if (status === 'stopped' && !state.batch.jog && state.batch.liters >= state.batch.target) {
      status = 'complete'
      message = '停機時已達目標量'
    }
    state.batch.status = status
    if(status==='complete'){
      try { finished.save(state.batch) }
      catch(error){
        console.error(error)
        record('alarm','達標鎖定無法寫入，重啟服務前請確認批次')
      }
    }
  }
  record(status === 'fault' ? 'alarm' : 'info', message)
}

async function trackBatch(total, reached = Date.now()) {
  if (state.batch?.status !== 'running') return
  if (!Number.isFinite(total) || total < lastTotal) {
    await endBatch('fault', '累積流量異常，已停止液鹼卸料')
    return
  }
  lastTotal = total
  state.batch.liters = total - baseline
  if (!state.batch.jog && total >= baseline + state.batch.target - (linked ? 1e-9 : 0)) {
    const start = singleStart
    singleStart = null
    await endBatch('complete', `達到目標 ${state.batch.target} L，已停止液鹼輸送（本次 ${Number(state.batch.liters.toFixed(3))} L，${directionNames[state.batch.direction]}）`)
    if (start && state.batch.status === 'complete') saveCompleted({...start, after:total, reached})
  }
}

const meter = production ? productionMeter(serial) : linked || simulation ? null : makeMeter(serial)
let simulatedAt = Date.now()
let simulatedTotal = db.prepare('SELECT total FROM samples ORDER BY ts DESC LIMIT 1').get()?.total ?? 1280
if (!simulation) {
  relay = await makeRelay(gpio, relayFailed, relayTest || production)
  state.gpioOk = true
}
function accrueSimulation() {
  const now = Date.now()
  if (state.pump) simulatedTotal += state.simulatedRate * (now - simulatedAt) / 60000
  simulatedAt = now
}
const period = production ? 200 : linked ? 500 : 2000
async function sample() {
  try {
    let reading
    if (internalMeter) {
      accrueSimulation()
      const flow = state.pump ? state.simulatedRate : 0
      reading = { flow, total: simulatedTotal, conductivity: 256 }
    } else {
      reading = linked && !production ? readQ485() : await meter.sample()
    }
    if (dual) {
      await dual.sample(reading)
      delete reading.pair
    }
    if (production && !state.dual.ready) throw Error(state.dual.error)
    if (!state.meterOk && state.ts !== startedAt) record('info', '流量計通訊恢復')
    Object.assign(state, reading, { meterOk: true })
    await trackBatch(reading.total, reading.received)
    if (relayTest && state.pump) {
      if (owner && (owner.readyState !== 1 || performance.now() - owner.lastSeen > 2500)) {
        await endBatch('stopped', '控制頁面離線，停止繼電器')
      } else if (performance.now() - startedOutput > 2500 && (!reading.motor || reading.flow <= 0)) {
        await endBatch('fault', '未收到正流量，停止空載測試')
      } else {
        await relay.set(true, 'hold')
      }
    }
    if (internalMeter && !state.pump) state.flow = 0
  } catch (error) {
    if (dual) await dual.fault(production ? '實表或控制異常：'+error.message : 'RS485 或控制異常').catch(relayFailed)
    if (state.meterOk || state.ts === startedAt) record('alarm', production ? 'PORT 2 無法運轉 · '+error.message : '流量計通訊異常')
    Object.assign(state, { meterOk: false, flow: null, total: null, conductivity: null })
    if (state.pump === true) await endBatch('fault', '流量計異常，已停止液鹼卸料').catch(relayFailed)
    if (!linked) console.error(error.message)
  }
  state.ts = Date.now()
  try {
    addSample.run(state.ts, state.flow, state.total, production ? (state.gpioOk ? Number(state.dual.lanes.some(l=>l.running)) : null) : state.pump === null ? null : Number(state.pump), state.density)
    if (dual) {
      const values = state.dual.lanes.flatMap(l => state.dual.ready && l.station!==null
        ? [l.flow, l.meter, state.gpioOk ? Number(l.running) : null]
        : [null,null,null])
      addDual.run(state.ts, ...values,state.density)
    }
    state.storageOk = true
  } catch (error) {
    state.storageOk = false
    console.error(error)
  }
  publish()
}
const startedAt = state.ts
record('info', production ? '正式運轉 · PORT 2 獨立計量，兩路已關閉' : relayTest ? 'RS485 空載測試，GPIO17 / GPIO27 已關閉' : linked ? 'RS485 聯動測試，GPIO 停用' : simulation ? '模擬模式啟動，水泵停止' : '硬體模式啟動，水泵輸出關閉')

app.use((req, res, next) => {
  if (req.headers.host !== `127.0.0.1:${port}`) return res.sendStatus(403)
  next()
})
app.use(express.json({ limit: '4kb' }))
const auth = createAuth(app, admin, origin, id => {
  gmail.cancel(id)
  for (const client of wss.clients) {
    if (client.sessionId === id) client.terminate()
  }
})
gmail.mount(app,auth)
driveRoutes(app)
completed.mount(app)
const suppliers = installSuppliers(app, databasePath)
const directories = [
  suppliers.prepare('SELECT id,name FROM suppliers WHERE id=?'),
  suppliers.prepare('SELECT id,name FROM recipients WHERE id=?')
]
function lookupPartner(index,id) {
  if (id == null) throw Error(index===1?'請選擇取料商':'請選擇供料商')
  const partner = Number.isSafeInteger(id) && directories[index]?.get(id)
  if (!partner) throw Error('廠商不存在，請重新選擇')
  return partner
}
app.get('/api/state', (_, res) => res.json(state))
async function startBatch(direction, target, jog = false, requireResume = false, partnerId = null) {
  if (state.dual?.busy) throw new Error('雙向頁正在運轉或等待停機')
  if (closing || (jog && !linked)) throw new Error('無法點動')
  if (state.pump === true) throw new Error('輸送進行中')
  if (typeof direction !== 'string' || !Object.hasOwn(directionNames, direction)) {
    throw new Error('請選擇輸送方向')
  }
  if (!simulation && !relayTest && direction !== hardwareDirection) {
    throw new Error(`硬體目前設定為 ${directionNames[hardwareDirection]}`)
  }
  const previous = state.batch
  if(previous?.status==='complete') throw Error('單向批次已達標，請先重設')
  const resume = !jog && previous?.status === 'stopped' && !previous.jog && previous.direction === direction
  if (requireResume && !resume) throw new Error('批次已變更，請確認畫面')
  if (resume) {
    if (target != null && Math.abs(target - previous.target) > 1e-9) {
      throw new Error('繼續輸送會沿用原目標。要開始新批次請先重設')
    }
    target = previous.target
  }
  if (!jog && (!Number.isFinite(target) || target <= 0 || (linked && target < 1))) throw new Error('請輸入大於零的目標量（L）')
  if (!state.gpioOk || !state.meterOk || Date.now() - state.ts > 8000) {
    throw new Error('流量計或 GPIO 狀態異常，無法啟動')
  }
  if (internalMeter) accrueSimulation()
  const reading = internalMeter ? { total: simulatedTotal } : linked ? readQ485() : await meter.sample()
  if (!Number.isFinite(reading.total) || reading.total < 0 ||
      (!jog && (!Number.isFinite(reading.total + target) || reading.total + target <= reading.total))) {
    throw new Error('無法依流量計累積讀值設定目標')
  }
  if (linked && (reading.motor || reading.flow !== 0)) throw new Error('請等候馬達停止')
  // Preserve completed volume across segments. Exclude meter changes while stopped.
  const liters = resume ? previous.liters : 0
  const remaining = target - liters
  if (!jog && remaining <= 0) throw new Error('本次已達標，請重設')
  const partner = jog ? null : lookupPartner(direction==='outbound'?1:0,partnerId)
  if (resume && previous.partner?.id!==partner.id) throw Error('繼續輸送須沿用原廠商')
  const limit = jog ? Number.MAX_SAFE_INTEGER : reading.total + Math.ceil(remaining - 1e-9)
  await setPump(true, { panel: reading.panel, limit, direction })
  singleStart = jog || resume ? null : {
    before:reading.total, partner, density:state.density, started:Date.now(), direction, station:internalMeter ? 0 : serial.slaveId
  }
  baseline = reading.total - liters
  lastTotal = reading.total
  if (linked) Object.assign(state, reading)
  state.batch = { jog, target, liters, status: 'running', direction, partner:resume?previous.partner:partner }
  if (resume) {
    record('info', `繼續輸送（${directionNames[direction]}），已完成 ${Number(liters.toFixed(3))} L，剩餘 ${Number(remaining.toFixed(3))} L`)
    return
  }
  record('info', jog ? `點動（${directionNames[direction]}）` : `啟動液鹼輸送（${directionNames[direction]}），目標 ${target} L`)
}

app.post('/api/dual', async (req, res) => {
  try {
    await serialize(async () => {
      const session = auth.authenticated(req)
      if (!session || !dual || closing) throw Error('請登入 RS485 測試模式')
      const client = [...wss.clients].find(c => c.sessionId === session && c.key && c.key === req.body?.relayKey)
      const {action,index,partnerId} = req.body ?? {}
      if(action==='start'){
        if(state.batch?.status==='complete') throw Error('單向批次已達標，請先重設')
        const missing=densityRequirement(req.body.density,state.density) || batchRequirement(req.body.unloaded,partnerId,req.body.target,index===1)
        if(missing) throw Error(missing)
      }
      if(production && action==='start' && (req.body.confirmReal!==true || !state.storageOk))
        throw Error('正式運轉需確認實體控制及資料庫正常')
      if(production && action==='start'){
        if(!state.dual.ready) throw Error('請先確認實表正常')
        // Recheck the actual meter immediately before energizing an output.
        await sample()
        if(!state.storageOk || !state.dual.ready || closing || !auth.authenticated(req))
          throw Error(state.dual.error || '實體控制條件不符')
      }
      const partner = action==='start' ? lookupPartner(index,partnerId) : null
      await dual.control(req.body ?? {}, client, partner)
      publish()
    })
    res.json(state.dual)
  } catch (e) { res.status(409).json({error:e.message}) }
})
app.post('/api/control', async (req, res) => {
  if (production) return res.status(409).json({error:'正式運轉請使用雙向輸送頁'})
  const { action, target, rate, direction = 'inbound' } = req.body ?? {}
  if (!['start', 'resume', 'stop', 'reset', 'set-rate'].includes(action)) return res.status(400).json({ error: '不支援的操作' })
  try {
    await serialize(async () => {
      if (!auth.authenticated(req)) return res.status(401).json({ error: '請先登入' })
      if (closing) throw new Error('服務關閉中')
      if (action === 'reset') {
        if (state.pump !== false) throw new Error('水泵停止後才可重設')
        if (state.batch && state.batch.direction !== direction) throw new Error('請切換至該批次的輸送方向')
        resetBatch(db,state,densityConfig,finished)
        record('info', '重設本次卸料進度')
      } else if (action === 'set-rate') {
        if (!internalMeter || !Number.isFinite(rate) || rate < 58.333 || rate > 583.333) {
          throw new Error('請輸入 58.333 至 583.333 L/min 的模擬流量')
        }
        accrueSimulation()
        state.simulatedRate = rate
        state.flow = state.pump ? rate : 0
        await trackBatch(simulatedTotal)
      } else if (action === 'stop') {
        if (internalMeter && state.batch?.status === 'running') {
          accrueSimulation()
          state.batch.liters = simulatedTotal - baseline
        }
        await endBatch('stopped', '手動停止液鹼卸料')
      } else {
        const missing=densityRequirement(req.body.density,state.density) || batchRequirement(req.body.confirmed,req.body.partnerId,target,direction==='outbound',linked)
        if(missing) throw Error(missing)
        let controller
        if (relayTest) {
          const session = auth.authenticated(req)
          controller = [...wss.clients].find(c => c.sessionId === session && c.key === req.body.relayKey &&
            c.readyState === 1 && performance.now() - c.lastSeen < 2500)
          if (!controller || !req.body.relayKey) throw new Error('請從實體繼電器測試畫面操作')
        }
        await startBatch(direction, target, false, action === 'resume', req.body.partnerId)
        if (relayTest) owner = controller
      }
      if (internalMeter) {
        state.total = simulatedTotal
        state.flow = state.pump ? state.simulatedRate : 0
      }
      publish()
    })
    if (!res.headersSent) res.json(state)
  } catch (error) {
    res.status(409).json({ error: error.message })
  }
})
function samples(query, limit) {
  const from = Number(query.from ?? 0)
  const to = Number(query.to ?? Date.now())
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to) return null
  return (query.dual === '1' ? selectDual : selectSamples).all(from, to, limit)
}
app.get('/api/samples', (req, res) => {
  const rows = samples(req.query, req.query.trend === '1' ? 600 : 500)
  if (!rows) return res.status(400).json({ error: '日期範圍無效' })
  res.json(rows)
})
// Convert legacy messages for display without rewriting the event log.
app.get('/api/events', (_, res) => {
  const events = db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 200').all()
  for (const e of events) {
    e.message = e.message.replace(/(-?\d+(?:\.\d+)?) m³(\/h)?/g, (_, value, hourly) =>
      Number((Number(value) * 1000 / (hourly ? 60 : 1)).toFixed(3)) + (hourly ? ' L/min' : ' L'))
  }
  res.json(events)
})
const meterScan = production ? null : detector(resolve('data/port2.json'))
app.get('/api/settings/port2', (_,res)=>res.json(production ? meter.live() : meterScan.state()))
app.post('/api/settings/port2', async (req,res)=>{
  if(production){
    if(req.body?.action==='live') return res.json(meter.live(req.body.outbound && serial.outboundId || 1))
    return res.status(409).json({error:'正式運轉由 PORT 2 專用輪詢，禁止掃描'})
  }
  if(req.body?.action==='assign'){
    const {id,counter}=req.body
    const found=meterScan.state()
    if(!relayTest || closing || found.status!=='found' || id!==found.candidate ||
      !Number.isInteger(id) || id<2 || id>247 || !['forward','reverse'].includes(counter)
      || state.pump!==false || state.dual.busy || !state.gpioOk)
      return res.status(409).json({error:'請在待機時重新搜尋並確認卸料站號與方向'})
    writeFileSync(outboundPath+'.tmp',JSON.stringify({id,counter})+'\n',{mode:0o600})
    renameSync(outboundPath+'.tmp',outboundPath)
    outbound={id,counter}
    record('info','下次正式運轉卸料 PORT 2 ID '+id+' '+counter)
    return res.json({...found,assigned:id})
  }
  if(req.body?.action==='live'){
    if(closing || config.mode==='hardware') return res.status(409).json({error:'PORT 2 無法監看'})
    return res.json(await meterScan.live())
  }
  if (req.body?.action==='stop') meterScan.stop()
  else if (['start','full','second'].includes(req.body?.action)) {
    const full=req.body.action==='full'
    const second=req.body.action==='second'
    if(second && !relayTest) return res.status(409).json({error:'請在繼電器測試模式搜尋卸料表'})
    if (full && meterScan.state().status!=='awaiting')
      return res.status(409).json({error:'請先執行快速搜尋'})
    if (closing || config.mode==='hardware' || meterScan.state().status==='running')
      return res.status(409).json({error:'目前無法啟動 PORT 2 偵測'})
    void meterScan.start(full,second)
  } else return res.status(400).json({error:'無效操作'})
  res.json(meterScan.state())
})
app.post('/api/settings/density',async(req,res)=>{
  try{
    await serialize(()=>{
      if(closing || !auth.authenticated(req)) throw Error('請重新登入')
      if(densityLocked(state)) throw Error('請先完成或重設批次再修改密度')
      state.density=densityConfig.write(req.body?.density)
      record('info',state.density===null?'已清除流體密度設定':'流體密度設定為 '+state.density+' kg/L')
      publish()
    })
    res.json({density:state.density})
  }catch(e){res.status(400).json({error:e.message})}
})
app.get('/api/settings', (_, res) => res.json({ density:state.density, mode:config.mode, outboundId:production?serial.outboundId:outbound?.id, selected:selectedMode(modePath), serial, gpio, period, hardwareDirection }))
app.post('/api/settings/mode', async (req,res) => {
  try {
    await serialize(() => {
      if (closing || !auth.authenticated(req)) throw Error('請重新登入')
      saveMode(modePath, req.body?.mode, state)
      record('info','下次啟動模式：'+(req.body.mode==='production'?'正式運轉':'RS485 繼電器測試'))
    })
    res.json({selected:req.body.mode})
  } catch(e) { res.status(409).json({error:e.message}) }
})
async function exportSamples(req,res) {
  const rows = samples(req.query, 10001)
  if (!rows) return res.status(400).json({ error: '日期範圍無效' })
  if (rows.length > 10000) return res.status(400).json({ error: '超過 10,000 筆，請縮小匯出日期範圍' })
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('流量紀錄')
  if (req.query.dual === '1') {
    sheet.addRow(['時間（台灣）', ...(production?['進料 ID 1',serial.outboundId?'卸料 ID '+serial.outboundId:'卸料未指定']:['進料 ID 02','卸料 ID 03']).flatMap(name =>
      ['流量 (L/min)','總表 (L)','運轉指令'].map(field => name+' '+field)), '流體密度設定值 (kg/L)'])
    for (const row of rows) {
      sheet.addRow([new Date(row.ts).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false,month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}),
        ...[2,3].flatMap(i => [row['flow'+i],row['meter'+i],row['run'+i] == null ? '未知' : row['run'+i] ? '啟動' : '停止']),row.density])
    }
  } else {
  sheet.addRow(['時間（台灣）', '即時流量 (L/min)', '累積量 (L)', '流體密度設定值 (kg/L)', '水泵輸出'])
  for (const row of rows) {
    sheet.addRow([new Date(row.ts).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
      row.flow, row.total, row.density, row.pump === null ? '未知' : row.pump ? '啟動' : '停止'])
  }
  }
  return deliver(req,res,req.query.dual==='1'?'NaOH-dual':'water-hmi',Buffer.from(await workbook.xlsx.writeBuffer()))
}
app.get('/api/export',exportSamples)
app.post('/api/export',exportSamples)
app.use(express.static(resolve('dist')))
app.use((error, req, res, next) => {
  console.error(error.type || error.name)
  res.status(error.status || 500).json({ error: '操作失敗，請檢查服務紀錄' })
})
server.on('upgrade', (req, socket, head) => {
  if (closing || req.url !== '/live' || req.headers.origin !== origin ||
      req.headers.host !== `127.0.0.1:${port}`) return socket.destroy()
  const id = auth.authenticated(req)
  if (!id) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  wss.handleUpgrade(req, socket, head, client => {
    client.sessionId = id
    if (linked) {
      client.key = crypto.randomUUID()
      client.lastSeen = performance.now()
      client.on('message', msg => {
        if (msg.toString() === 'alive') client.lastSeen = performance.now()
      })
      client.on('close', () => {
        serialize(async () => {
          if (!closing && dual.owns(client)) {
            await dual.halt('all')
            publish()
          }
          if (!closing && owner === client && state.pump) {
            await endBatch('stopped', '控制頁面已關閉，停止繼電器')
            publish()
          }
        }).catch(relayFailed)
      })
    }
    client.send(JSON.stringify({ ...state, relayKey: client.key }))
  })
})
function poll() {
  sampling = serialize(sample).finally(() => {
    if (!closing) timer = setTimeout(poll, period)
  })
}
server.listen(port, '127.0.0.1', () => {
  if ((relayTest || production) && !process.env.HMI_DB) {
    writeFileSync('data/active-mode.tmp',config.mode,{mode:0o600})
    renameSync('data/active-mode.tmp','data/active-mode')
  }
  if (linked && !production) demo = openDemo(state, serialize, startBatch,
    () => endBatch('stopped', '操作面板停止輸送'), publish)
  console.log(`HMI ${origin} (${config.mode})`)
  poll()
})
server.on('error', async error => {
  console.error(error)
  await shutdown()
  process.exitCode = 1
})
async function shutdown() {
  if (closing) return
  closing = true
  meterScan?.stop()
  gmail.close()
  demo?.close()
  clearTimeout(timer)
  server.close()
  for (const client of wss.clients) client.terminate()
  await sampling
  await serialize(async () => {
    if (dual) await dual.halt('all')
    if (state.gpioOk) await setPump(false)
  }).catch(relayFailed)
  relay?.close()
  meter?.close()
  suppliers.close()
  db.close()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
