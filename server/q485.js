import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const path = `/run/user/${process.getuid()}/noah-q485.json`
const command = path.replace('.json', '-motor.json')
let active

// A command only applies to the panel that supplied the batch baseline.
export function commandMotor(run) {
  const next = run ?? { panel: null, limit: null }
  writeFileSync(command + '.tmp', JSON.stringify({ ...next, ts: Date.now() }), { mode: 0o600 })
  renameSync(command + '.tmp', command)
  active = run
}

export function readQ485() {
  const data = JSON.parse(readFileSync(path, 'utf8'))
  const age = Date.now() - data.ts
  if (!Number.isSafeInteger(data.ts) || age < 0 || age > 1500 ||
      typeof data.panel !== 'string' || typeof data.motor !== 'boolean' ||
      (active && active.panel !== data.panel) ||
      !Number.isFinite(data.flow) || !Number.isFinite(data.ec) ||
      !Number.isSafeInteger(data.forwardLiters) || data.forwardLiters < 0) {
    throw new Error('PORT 1 未收到有效的 Q 系列回覆')
  }
  if (active) commandMotor(active)
  return { flow: data.flow * 1000 / 60, total: data.forwardLiters, conductivity: data.ec,
    panel: data.panel, motor: data.motor, received: data.ts, pair: data.dual }
}

// On a manual stop, wait for the final zero-flow frame before freezing the batch.
export async function stoppedReading() {
  const since = Date.now()
  for (let i = 0; i < 30; i++) {
    await delay(50)
    const reading = readQ485()
    if (reading.received >= since && !reading.motor && reading.flow === 0) return reading
  }
  throw new Error('未收到停機回覆')
}
