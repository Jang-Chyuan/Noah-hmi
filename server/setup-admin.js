import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { credentialPath, derivePassword } from './auth.js'

const [username, ...options] = process.argv.slice(2)
if (!username || !/^[A-Za-z0-9_.-]{1,100}$/.test(username) ||
    options.length > 1 || (options.length && options[0] !== '--replace')) {
  throw new Error('用法 npm run setup-admin -- <帳號> [--replace]')
}

const password = randomBytes(24).toString('base64url')
const salt = randomBytes(16)
const hash = await derivePassword(password, salt, 32)
const credentials = JSON.stringify({ username, salt: salt.toString('hex'), hash: hash.toString('hex') })
mkdirSync(dirname(credentialPath), { recursive: true, mode: 0o700 })
if (options.length) {
  const temporary = `${credentialPath}.${randomBytes(8).toString('hex')}.tmp`
  writeFileSync(temporary, credentials, { flag: 'wx', mode: 0o600 })
  renameSync(temporary, credentialPath)
} else {
  writeFileSync(credentialPath, credentials, { flag: 'wx', mode: 0o600 })
}
console.log(`帳號 ${username}\n密碼 ${password}`)
