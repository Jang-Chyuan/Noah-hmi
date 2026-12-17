import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'

export const derivePassword = promisify(scrypt)
export const credentialPath = process.env.HMI_AUTH_FILE || 'data/admin.json'

const sessionLifetime = 8 * 60 * 60 * 1000
const cookie = 'hmi_session'
const cookieOptions = { httpOnly: true, sameSite: 'strict', path: '/' }

export function readAdmin() {
  const { username, salt, hash } = JSON.parse(readFileSync(credentialPath, 'utf8'))
  if (typeof username !== 'string' || !username || !/^[0-9a-f]{32}$/.test(salt) ||
      !/^[0-9a-f]{64}$/.test(hash)) throw new Error('管理者帳號設定無效')
  return { username, salt: Buffer.from(salt, 'hex'), hash: Buffer.from(hash, 'hex') }
}

export function createAuth(app, admin, origin, onRevoke) {
  const sessions = new Map()
  let failedAttempts = 0
  let nextAttempt = 0
  let verifying = false

  function sessionId(req) {
    return /(?:^|;\s*)hmi_session=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
  }

  function revoke(id) {
    const session = sessions.get(id)
    if (!session) return
    clearTimeout(session.timer)
    sessions.delete(id)
    onRevoke(id)
  }

  function authenticated(req) {
    const id = sessionId(req)
    const session = sessions.get(id)
    if (session && session.expiresAt > Date.now()) return id
    if (session) revoke(id)
  }

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST' && req.headers.origin !== origin) return res.sendStatus(403)
    next()
  })

  app.get('/api/session', (req, res) => {
    res.json({ username: authenticated(req) ? admin.username : null })
  })

  app.post('/api/login', async (req, res) => {
    const { username, password } = req.body ?? {}
    if (verifying || Date.now() < nextAttempt) {
      return res.status(429).json({ error: '請稍候再試' })
    }
    if (typeof username !== 'string' || typeof password !== 'string' ||
        username.length > 100 || !password || password.length > 256) {
      return res.status(400).json({ error: '請輸入管理者帳號與密碼' })
    }
    verifying = true
    try {
      const candidate = await derivePassword(password, admin.salt, 32)
      if (!timingSafeEqual(candidate, admin.hash) || username !== admin.username) {
        failedAttempts = Math.min(failedAttempts + 1, 5)
        nextAttempt = Date.now() + 1000 * 2 ** (failedAttempts - 1)
        return res.status(401).json({ error: '帳號或密碼錯誤' })
      }

      failedAttempts = 0
      revoke(sessionId(req))
      const id = randomBytes(32).toString('hex')
      const timer = setTimeout(() => revoke(id), sessionLifetime).unref()
      sessions.set(id, { timer, expiresAt: Date.now() + sessionLifetime })
      res.cookie(cookie, id, { ...cookieOptions, maxAge: sessionLifetime }).json({ username: admin.username })
    } finally {
      verifying = false
    }
  })

  app.post('/api/logout', (req, res) => {
    revoke(sessionId(req))
    res.clearCookie(cookie, cookieOptions).sendStatus(204)
  })

  app.use('/api', (req, res, next) => {
    if (!authenticated(req)) return res.status(401).json({ error: '請先登入' })
    next()
  })
  return { authenticated }
}
