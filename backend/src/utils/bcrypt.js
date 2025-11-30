import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'crypto'
import { promisify } from 'util'

const scrypt = promisify(_scrypt)

async function hash (password) {
  const salt = randomBytes(16)
  const derivedKey = await scrypt(password, salt, 64)
  return `scrypt:${salt.toString('hex')}:${Buffer.from(derivedKey).toString('hex')}`
}

async function compare (password, stored) {
  if (!stored || typeof stored !== 'string') return false
  const [prefix, saltHex, hashHex] = stored.split(':')
  if (prefix !== 'scrypt' || !saltHex || !hashHex) return false

  const derivedKey = await scrypt(password, Buffer.from(saltHex, 'hex'), 64)
  return timingSafeEqual(Buffer.from(hashHex, 'hex'), Buffer.from(derivedKey))
}

export default { hash, compare }
