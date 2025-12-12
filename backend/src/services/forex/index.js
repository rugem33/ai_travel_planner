import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

// Frankfurter.app: 무료 ECB 기반 환율 API
// 문서: https://www.frankfurter.app/docs/
// 예시: https://api.frankfurter.app/latest?from=USD&to=KRW

const CACHE_PREFIX = 'forex:rate'
const DEFAULT_TTL = 30 * 60 // 30분

// 환율 정보 조회 함수
export async function getFxRate ({ from = 'USD', to = 'KRW' } = {}) {
  const base = String(from || '').toUpperCase()
  const target = String(to || '').toUpperCase()
  if (!/^([A-Z]{3})$/.test(base) || !/^([A-Z]{3})$/.test(target)) {
    throw new Error('Invalid currency code')
  }

  if (base === target) return 1

  const cacheKey = `${CACHE_PREFIX}:${base}:${target}`
  const redis = await getRedisClient()
  const cached = await redis.get(cacheKey)
  if (cached) return Number(cached)

  const resp = await axios.get('https://api.frankfurter.app/latest', {
    params: { from: base, to: target },
    family: 4
  })
  const rate = Number(resp.data?.rates?.[target])
  if (!rate || Number.isNaN(rate)) {
    throw new Error('FX rate not available')
  }

  await redis.set(cacheKey, String(rate), 'EX', DEFAULT_TTL)
  return rate
}
