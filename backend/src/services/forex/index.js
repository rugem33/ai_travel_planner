import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

// Frankfurter.app: free ECB-based FX rates
// Docs: https://www.frankfurter.app/docs/
// Example: https://api.frankfurter.app/latest?from=USD&to=KRW

const CACHE_PREFIX = 'forex:rate'
const DEFAULT_TTL = 30 * 60 // 30 minutes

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
    params: { from: base, to: target }
  })
  const rate = Number(resp.data?.rates?.[target])
  if (!rate || Number.isNaN(rate)) {
    throw new Error('FX rate not available')
  }

  await redis.set(cacheKey, String(rate), 'EX', DEFAULT_TTL)
  return rate
}
