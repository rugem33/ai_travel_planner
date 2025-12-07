import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'crypto'
import { promisify } from 'util'

// scrypt 함수를 Promise 기반으로 변환
const scrypt = promisify(_scrypt)

// 비밀번호 해시 생성 함수
async function hash (password) {
  // 16바이트 무작위 솔트 생성
  const salt = randomBytes(16)
  // scrypt 알고리즘을 사용하여 키 유도 (64바이트 길이)
  const derivedKey = await scrypt(password, salt, 64)
  // 저장 포맷: scrypt:솔트(hex):해시(hex)
  return `scrypt:${salt.toString('hex')}:${Buffer.from(derivedKey).toString('hex')}`
}

// 비밀번호 검증 함수
async function compare (password, stored) {
  if (!stored || typeof stored !== 'string') return false
  const [prefix, saltHex, hashHex] = stored.split(':')
  // 포맷 검증
  if (prefix !== 'scrypt' || !saltHex || !hashHex) return false

  // 입력된 비밀번호와 저장된 솔트로 키 유도
  const derivedKey = await scrypt(password, Buffer.from(saltHex, 'hex'), 64)
  // 타이밍 공격 방지를 위해 timingSafeEqual 사용
  return timingSafeEqual(Buffer.from(hashHex, 'hex'), Buffer.from(derivedKey))
}

export default { hash, compare }
