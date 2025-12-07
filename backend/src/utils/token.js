import { createHmac, timingSafeEqual } from 'crypto'

const defaultSecret = process.env.JWT_SECRET || 'development-secret'
const DEFAULT_EXPIRY_MS = 1000 * 60 * 60 * 24 * 7 // 기본 만료 시간: 7일

// Base64URL 인코딩 함수
function base64UrlEncode (data) {
  return Buffer.from(data).toString('base64url')
}

// Base64URL 디코딩 함수
function base64UrlDecode (data) {
  return Buffer.from(data, 'base64url').toString('utf8')
}

// JWT 토큰 생성 함수
export function signToken (payload, { secret = defaultSecret, expiresIn = DEFAULT_EXPIRY_MS } = {}) {
  // 헤더 생성 (HS256 알고리즘)
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const now = Date.now()
  // 페이로드 생성 (발행 시간 및 만료 시간 포함)
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresIn }))
  // 서명 생성
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${signature}`
}

// JWT 토큰 검증 함수
export function verifyToken (token, { secret = defaultSecret } = {}) {
  const [header, body, signature] = (token || '').split('.')
  if (!header || !body || !signature) {
    throw new Error('Invalid token format')
  }

  // 서명 재생성 및 검증
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  const signatureBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)

  // 타이밍 공격 방지를 위해 timingSafeEqual 사용
  if (signatureBuffer.length !== expectedBuffer.length || !timingSafeEqual(signatureBuffer, expectedBuffer)) {
    throw new Error('Invalid token signature')
  }

  // 페이로드 디코딩 및 만료 시간 확인
  const payload = JSON.parse(base64UrlDecode(body))
  if (payload.exp && payload.exp < Date.now()) {
    throw new Error('Token expired')
  }

  return payload
}
