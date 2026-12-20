import { existsSync, readFileSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'

const path = `/run/user/${process.getuid()}/noah-dual.json`
const names = ['進料', '卸料']

// Targets in whole litres. Keep millilitre precision on physical counters.
const roundLitres = n => Math.round(n*1000)/1000
export function createDual(state, drive, record, send = data => {
  writeFileSync(path + '.tmp', JSON.stringify(data), {mode:0o600})
  renameSync(path + '.tmp', path)
}, saveCompleted = () => {}, onReset = () => {}) {
  const starts = new Map()
  const stations = state.production ? state.stations : [2,3]
  if(state.production && (stations?.length!==2 || stations[0]!==1 ||
    (stations[1]!==null && (!Number.isInteger(stations[1]) || stations[1]<2 || stations[1]>247))))
    throw Error('實表站號設定錯誤')
  const lanes = stations.map(station => ({
    station, target:100, done:0, total:0, flow:0, running:false, status:'待啟動', limit:null
  }))
  // Restore completed totals only during an explicit maintenance handover.
  const handover = process.env.HMI_DUAL_HANDOVER
  if (!state.production && handover && existsSync(handover)) {
    const saved = JSON.parse(readFileSync(handover, 'utf8'))
    lanes.forEach((lane,i) => {
      const {target, done, total} = saved[i]
      if (![target, done, total].every(Number.isSafeInteger) || target < 1 ||
          done < 0 || done > target || total < done) throw Error('無效的雙向累積量')
      const partner=saved[i].partner
      if(done===target && Number.isSafeInteger(partner?.id) && typeof partner.name==='string')
        lane.partner={id:partner.id,name:partner.name}
      Object.assign(lane, {target, done, total, status:done === target ? '已達標' : done ? '已暫停' : '待啟動'})
    })
    unlinkSync(handover)
  }
  const view = state.dual = { lanes, ready:false, busy:false, error:'' }
  let owner, panel, token, pendingAt, received
  const active = () => lanes.some(l => l.running)
  const alive = c => c?.readyState === 1 && performance.now()-c.lastSeen < 2500
  function write() {
    if (state.production) return
    send({panel, token, ts:Date.now(), runs:lanes.map(l => l.running ? {limit:l.limit} : null)})
  }
  function pause(l, status) {
    starts.delete(l)
    if (l.running) l.stoppedAt=performance.now()
    l.running = false
    l.status = status
  }
  function clear(reason) {
    for (const l of lanes) {
      if (l.running || l.limit !== null) pause(l, '異常停止')
      l.limit = null
    }
    owner = token = null
    view.ready = view.busy = false
    view.error = reason
    try { write() } catch {}
  }
  async function fault(reason) {
    const wasOn = active()
    if (view.busy) record('alarm', '雙向輸送：' + reason)
    clear(reason)
    if (wasOn && state.gpioOk) await drive(false)
  }
  async function apply() {
    const on = active()
    try {
      await drive(on, 'dual' + lanes.map(l => Number(l.running)).join(''))
      if (!on) owner = null
      token = crypto.randomUUID()
      pendingAt = performance.now()
      view.busy = true
      write()
      record('info', (state.production ? '雙向實表 ' : '雙向空載 ') + lanes.map((l,i) => names[i]+(l.running?'啟動':l.status)).join(' / '))
    } catch (e) {
      clear(e.message)
      if (state.gpioOk) await drive(false)
      throw e
    }
  }
  async function halt(index) {
    let changed = false
    lanes.forEach((l,i) => {
      if (l.running && (index === i || index === 'all')) {
        pause(l, '已暫停')
        changed = true
      }
    })
    if (changed) {
      await apply()
      if (state.production) view.busy=active() || lanes.some(l=>l.limit!==null)
    }
  }
  async function sample(data) {
    const pair = data?.pair
    if (!pair || pair.readings?.length !== 2 || pair.readings.some((r,i) =>
      lanes[i].station===null ? r!==null : !r || (state.production && r.station!==lanes[i].station) ||
      !(state.production ? Number.isFinite(r.liters) && Number.isSafeInteger(Math.round(r.liters*1000))
        : Number.isSafeInteger(r.liters)) || r.liters < 0 || !Number.isFinite(r.flow) || r.flow < 0 || r.flow > 35)
      || (view.busy && data.panel !== panel)) return fault('雙向 RS485 讀值異常')
    if(state.production){
      if(!Number.isSafeInteger(data.received) || Date.now()-data.received>1300 || data.received>Date.now())
        return fault('實表讀值逾時')
      for(const [i,l] of lanes.entries()){
        if(l.limit!==null && pair.readings[i].liters<l.meter) return fault('實表累積量倒退')
      }
    }
    panel = data.panel
    received = data.received
    if (active() && !alive(owner)) return halt('all')
    const ack = state.production || (token && pair.token === token)
    if (token && !ack && performance.now()-pendingAt > 1500) return fault('模擬站未確認指令')
    let changed = false
    const finished = []
    for (const [i,l] of lanes.entries()) {
      const r = pair.readings[i]
      if(l.station===null){l.status='尚未指定卸料表';continue}
      l.local = r.local === true
      // FC04 input is cubic metres per hour. HMI and desktop use L/min.
      l.flow = r.flow * 1000 / 60
      l.ec = r.ec
      l.meter = r.liters
      if (l.limit === null) {
        if (!l.local && r.flow !== 0) return fault(state.production?'待機時實表仍有流量':'站號仍有流量')
        continue
      }
      if (l.local) return fault('站號由 Q 系列獨立模擬中')
      const next = roundLitres(l.target - (l.limit - r.liters))
      if (next < l.done || (!state.production && next > l.target)) return fault('累積值異常')
      if(state.production && next>l.done) l.lastProgress=performance.now()
      l.total = roundLitres(l.total + next - l.done)
      l.done = next
      if (next >= l.target) {
        const start = starts.get(l)
        if (l.running && start) finished.push({...start, after:r.liters, reached:received})
        changed ||= l.running
        pause(l, '已達標')
      }
      if (state.production) {
        if (r.flow>0) l.lastFlow=performance.now()
        if (l.running && performance.now()-l.lastFlow>2500) return fault('實表超過 2.5 秒無對應流量')
        if (l.running && performance.now()-l.lastProgress>2500) return fault('實表超過 2.5 秒無累積增量')
        if (!l.running && r.flow>0 && performance.now()-l.stoppedAt>2500) return fault('停止指令後仍有流量')
      } else if (ack && l.running && r.flow <= 0) return fault('未收到正流量，請確認 Q 系列設定')
      if (ack && !l.running && r.flow === 0) l.limit = null
    }
    view.ready = true
    view.error = ''
    if (changed) {
      await apply()
      for (const batch of finished) saveCompleted(batch)
      return
    }
    if (ack && !active() && (!state.production || lanes.every(l=>l.limit===null))) {
      token = null
      view.busy = false
    }
    if (active()) {
      await drive(true, 'hold')
      write()
    }
  }
  async function control({action,index,target,unloaded}, client, partner=null) {
    if (index !== 'all' && index !== 0 && index !== 1) throw Error('請選擇輸送方向')
    if (action === 'stop') return halt(index)
    if (owner && owner !== client) throw Error('其他頁面正在操作')
    const l = lanes[index]
    if (l?.station===null) throw Error('尚未指定獨立卸料表，GPIO27 停用')
    if (!l || l.running || l.limit !== null) throw Error('請等候停機回覆')
    if (l.local) throw Error('請先在 Q 系列停止該站獨立模擬')
    if (action === 'reset') {
      onReset(l)
      l.partner = null
      l.done = 0
      l.status = '待啟動'
      return
    }
    if (state.production && unloaded!==true) throw Error('請確認實體控制')
    if (action !== 'start' || !alive(client) || (state.relayTest && unloaded !== true))
      throw Error('請在雙向頁確認接點空載')
    if (!view.ready || !state.gpioOk || state.pump !== false || state.batch?.status === 'stopped' ||
        Date.now()-received > 1300 || Date.now()<received || l.flow !== 0)
      throw Error('請確認單向已結束、GPIO 與流量計通訊正常')
    if (!Number.isSafeInteger(target) ||
        target < 1 || target > 9999000 || (l.done && target !== l.target) || l.done >= target)
      throw Error('請確認目標，已達標請先重設')
    if(l.partner && (l.partner.id!==partner?.id || l.target!==target)) throw Error('繼續輸送須沿用原廠商及目標量')
    const fresh = l.status === '待啟動'
    const before = l.meter
    if (state.production) l.lastProgress=l.lastFlow=performance.now()
    l.partner ??= partner
    Object.assign(l, {target,limit:roundLitres(l.meter+target-l.done),running:true,status:'運轉中'})
    owner = client
    await apply()
    if (fresh) starts.set(l, {before, partner, density:state.density, started:Date.now(), station:l.station,
      direction:index === 0 ? 'inbound' : 'outbound'})

  }
  return {sample, control, halt, fault, clear, owns:c => owner === c}
}
