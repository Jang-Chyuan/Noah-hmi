// Local desktop client only. This socket is created exclusively in q485 mode.
import { createServer } from 'node:net'
import { chmodSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'

export function openDemo(state, serialize, start, stop, publish) {
  if (!state.linked || !(state.simulation || state.relayTest)) throw new Error('僅限 RS485 演練')
  const path = `/run/user/${process.getuid()}/noah-motor-${state.relayTest ? 'relay' : 'demo'}.sock`
  const peers = new Set()
  let jog, cooldown = 0, closed = false

  function cancel() {
    if (jog) {
      clearTimeout(jog.timer)
      jog = null
      cooldown = performance.now() + 2000
    }
  }
  function finish(owner, peer) {
    return serialize(async () => {
      if (closed || (!state.pump && !state.dual?.busy) || (owner && jog !== owner) || (peer && jog?.peer !== peer)) return
      await stop()
      publish()
    }).catch(error => console.error(error.message))
  }
  function refresh(run) {
    clearTimeout(run.timer)
    run.timer = setTimeout(() => finish(run), Math.max(0, Math.min(450, run.until - performance.now())))
  }
  function send(peer, value) {
    if (value === state && state.dual?.busy) value = {...state, pump:true, batch:null}
    if (!peer.destroyed) peer.write(JSON.stringify(value) + '\n')
  }
  const server = createServer(peer => {
    peers.add(peer)
    peer.on('error', () => peer.destroy())
    peer.on('close', () => {
      peers.delete(peer)
      finish(null, peer)
    })
    send(peer, state)
    const input = createInterface({ input: peer })
    input.on('error', () => peer.destroy())
    input.on('line', line => {
      let msg
      try { msg = JSON.parse(line) } catch { return peer.destroy() }
      if (!msg || closed) return
      if (msg.action === 'stop') return void finish()
      if (msg.action === 'release') {
        finish(null, peer)
        return
      }
      const fresh = () => Number.isSafeInteger(msg.ts) && Math.abs(Date.now() - msg.ts) < 400
      if (msg.action === 'hold') {
        if (jog?.peer === peer && fresh()) refresh(jog)
        return
      }
      if (msg.action !== 'start' || (state.relayTest && msg.relayTest !== true)) return
      serialize(async () => {
        if (closed || peer.destroyed || !fresh()) throw new Error('點動逾時，請重新操作')
        if (performance.now() < cooldown) throw new Error('請等待點動間隔 2 秒')
        await start(msg.direction, null, true)
        jog = { peer, until: performance.now() + 5000 }
        refresh(jog)
        publish()
      }).catch(error => send(peer, { error: error.message }))
    })
  })
  // The HMI has already acquired its exclusive TCP listener.
  rmSync(path, { force: true })
  server.listen(path, () => chmodSync(path, 0o600))
  return {
    cancel,
    update() { for (const peer of peers) send(peer, state) },
    close() {
      closed = true
      cancel()
      for (const peer of peers) peer.destroy()
      server.close()
    }
  }
}
