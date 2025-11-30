import { createHmac, timingSafeEqual } from 'crypto'

const defaultSecret = process.env.JWT_SECRET || 'development-secret'
const DEFAULT_EXPIRY_MS = 1000 * 60 * 60 * 24 * 7

function base64UrlEncode (data) {
  return Buffer.from(data).toString('base64url')
}

function base64UrlDecode (data) {
  return Buffer.from(data, 'base64url').toString('utf8')
}

export function signToken (payload, { secret = defaultSecret, expiresIn = DEFAULT_EXPIRY_MS } = {}) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const now = Date.now()
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresIn }))
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${signature}`
}

export function verifyToken (token, { secret = defaultSecret } = {}) {
  const [header, body, signature] = (token || '').split('.')
  if (!header || !body || !signature) {
    throw new Error('Invalid token format')
  }

  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  const signatureBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)

  if (signatureBuffer.length !== expectedBuffer.length || !timingSafeEqual(signatureBuffer, expectedBuffer)) {
    throw new Error('Invalid token signature')
  }

  const payload = JSON.parse(base64UrlDecode(body))
  if (payload.exp && payload.exp < Date.now()) {
    throw new Error('Token expired')
  }

  return payload
}
