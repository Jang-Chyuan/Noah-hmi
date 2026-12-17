import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import ModbusRTU from 'modbus-serial'

export function makeMeter(config) {
  const client = new ModbusRTU()
  client.setID(config.slaveId)
  client.setTimeout(1000)
  async function read(register) {
    if (!register) return null
    const { address, type, table, scale = 1, wordOrder = 'high-first' } = register
    const count = type.endsWith('32') ? 2 : 1
    const method = table === 'input' ? 'readInputRegisters' : 'readHoldingRegisters'
    const { data } = await client[method](address, count)
    if (count === 2 && wordOrder === 'low-first') data.reverse()
    const buffer = Buffer.alloc(count * 2)
    data.forEach((word, index) => buffer.writeUInt16BE(word, index * 2))
    const decoders = { uint16: 'readUInt16BE', int16: 'readInt16BE', uint32: 'readUInt32BE', int32: 'readInt32BE', float32: 'readFloatBE' }
    const value = buffer[decoders[type]](0) * scale
    if (!Number.isFinite(value)) throw new Error('Modbus 回傳無效數值')
    return value
  }
  return {
    async sample() {
      if (!client.isOpen) {
        const { path, baudRate, parity, stopBits } = config
        await client.connectRTUBuffered(path, { baudRate, parity, stopBits, dataBits: 8 })
      }
      try {
        return { flow: await read(config.flow), total: await read(config.total), conductivity: await read(config.conductivity) }
      } catch (error) {
        await new Promise(resolve => client.close(resolve))
        throw error
      }
    },
    close() { if (client.isOpen) client.close(() => {}) }
  }
}

export async function makeRelay({ chip, line, activeLow }, onFailure, pair = false) {
  const script = fileURLToPath(new URL(pair ? './relay_pair.py' : './gpio.py', import.meta.url))
  const args = pair ? [chip, String(activeLow)] : [chip, String(line), String(activeLow)]
  const child = spawn('/usr/bin/python3', ['-u', script, ...args], {
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const output = createInterface({ input: child.stdout })
  let closing = false
  const failure = () => {
    if (!closing) { closing = true; onFailure() }
  }
  child.on('exit', failure)
  child.on('error', failure)
  child.stdin.on('error', failure)

  async function expect(message, write) {
    const signal = AbortSignal.timeout(1500)
    const response = once(output, 'line', { signal })
    write?.()
    const [line] = await response
    if (line !== message) throw new Error('GPIO 回應異常')
  }

  try {
    await expect('ready')
  } catch (error) {
    closing = true
    child.stdin.end()
    throw error
  }

  return {
    async set(enabled, direction) {
      try {
        if (closing) throw new Error('GPIO 已離線')
        const command = !enabled ? 'off' : pair ? direction : 'on'
        await expect('ok', () => child.stdin.write(command + '\n'))
      } catch (error) {
        child.stdin.end()
        failure()
        throw error
      }
    },
    close() { closing = true; child.stdin.end() }
  }
}
