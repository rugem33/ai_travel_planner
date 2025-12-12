import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

// (4) PHP 또는 서버 응용프로그램을 이용한 JSON 파일 기반 데이터 저장 및 검색 기능
// Amadeus API와 연동하여 항공권 및 공항 정보를 검색하는 서비스 모듈입니다.
// OAuth2 인증 토큰을 관리하고, 검색 결과를 JSON 형식으로 가공하여 반환합니다.

const AMA_BASE_URL = 'https://test.api.amadeus.com'
const TOKEN_CACHE_KEY = 'amadeus_access_token'
const TOKEN_TTL_SECONDS = 15 * 60
const AIRPORT_KEYWORD_PATTERN = /^[A-Za-z0-9]{3,10}$/
const AIRPORT_KEYWORD_COOLDOWN_MS = 5 * 60 * 1000

const airportKeywordCooldown = new Map()

// 공항 검색 키워드 정규화 함수
function normalizeAirportKeyword (airportCode) {
  if (typeof airportCode !== 'string') return null
  const keyword = airportCode.trim().toUpperCase()
  if (!keyword || !AIRPORT_KEYWORD_PATTERN.test(keyword)) return null
  return keyword
}

// 키워드 쿨다운 확인 함수 (API 과도한 호출 방지)
function isKeywordUnderCooldown (keyword) {
  const expiresAt = airportKeywordCooldown.get(keyword)
  if (!expiresAt) return false
  if (Date.now() > expiresAt) {
    airportKeywordCooldown.delete(keyword)
    return false
  }
  return true
}

// 키워드 쿨다운 시작 함수
function startKeywordCooldown (keyword, reason) {
  const expiresAt = Date.now() + AIRPORT_KEYWORD_COOLDOWN_MS
  airportKeywordCooldown.set(keyword, expiresAt)
  console.warn('airport keyword added to cooldown', { keyword, reason, until: new Date(expiresAt).toISOString() })
}

// Amadeus API 액세스 토큰 발급 및 캐싱 함수
async function getAccessToken () {
  const redis = await getRedisClient()
  const cachedToken = await redis.get(TOKEN_CACHE_KEY)
  if (cachedToken) {
    return cachedToken
  }

  const authResponse = await axios.post(
    `${AMA_BASE_URL}/v1/security/oauth2/token`,
    new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.AMADEUS_CLIENT_ID,
      client_secret: process.env.AMADEUS_CLIENT_SECRET
    }),
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      family: 4
    }
  )

  const token = authResponse.data.access_token
  const expiresIn = authResponse.data.expires_in || TOKEN_TTL_SECONDS

  await redis.set(TOKEN_CACHE_KEY, token, 'EX', expiresIn - 60)
  return token
}

/**
 * 공항/도시 검색 (Airport & City Search)
 * @param {Object} options
 * @param {string} options.keyword - 검색 키워드(영문 공항/도시명, IATA 코드 등)
 * @param {string} [options.subType='AIRPORT'] - 'AIRPORT' | 'CITY' | 'AIRPORT,CITY'
 * @param {number} [options.pageLimit=20] - 최대 반환 개수
 * @returns {Promise<Array<{code:string,name:string,city:string,country?:string}>>}
 */
export async function searchAirports ({ keyword, subType = 'AIRPORT', pageLimit = 20 } = {}) {
  const normalizedKeyword = normalizeAirportKeyword(keyword)
  if (!normalizedKeyword) {
    console.warn('searchAirports skipped due to invalid keyword', { keyword })
    return []
  }
  if (isKeywordUnderCooldown(normalizedKeyword)) {
    console.warn('searchAirports skipped due to cooldown', { keyword: normalizedKeyword })
    return []
  }
  const token = await getAccessToken()
  try {
    const response = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        subType,
        keyword: normalizedKeyword,
        'page[limit]': pageLimit
      },
      family: 4
    })

    const list = Array.isArray(response.data?.data) ? response.data.data : []
    return list
      .filter(item => item?.iataCode && (item?.name || item?.detailedName))
      .map(item => ({
        code: String(item.iataCode).toUpperCase(),
        name: String(item.name || item.detailedName || '').trim(),
        city: String(item.address?.cityName || '').trim(),
        country: String(item.address?.countryName || '').trim(),
        type: String(item.subType || '').toUpperCase() // AIRPORT | CITY
      }))
  } catch (err) {
    const status = err?.response?.status
    if (status === 400) {
      console.warn('searchAirports 400 BAD_REQUEST', {
        keyword: normalizedKeyword,
        data: err?.response?.data,
        params: err?.config?.params
      })
      startKeywordCooldown(normalizedKeyword, status)
      return []
    }
    console.warn('searchAirports failed', err?.message)
    return []
  }
}

// 항공권 검색 함수
export async function fetchFlights ({ origin, destination, departureDate, returnDate, adults }) {
  const token = await getAccessToken()
  const params = {
    originLocationCode: origin,
    destinationLocationCode: destination,
    departureDate,
    adults,
    nonStop: true
  }
  if (returnDate) params.returnDate = returnDate
  const response = await axios.get(`${AMA_BASE_URL}/v2/shopping/flight-offers`, {
    headers: { Authorization: `Bearer ${token}` },
    params,
    family: 4
  })

  return response.data
}

/**
 * 공항 코드로 좌표 조회 (키워드 검색 후 매칭)
 * @param {string} airportCode
 * @returns {Promise<{code:string|null, latitude:number|null, longitude:number|null}>}
 */
export async function getAirportCoordinates (airportCode) {
  const keyword = normalizeAirportKeyword(airportCode)
  if (!keyword) {
    console.warn('getAirportCoordinates skipped due to invalid airport keyword', { airportCode })
    return { code: null, latitude: null, longitude: null }
  }
  if (isKeywordUnderCooldown(keyword)) {
    console.warn('getAirportCoordinates skipped due to cooldown', { keyword })
    return { code: null, latitude: null, longitude: null }
  }
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        subType: 'AIRPORT',
        keyword,
        'page[limit]': 5
      },
      family: 4
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const match = list.find(item => String(item.iataCode).toUpperCase() === keyword) || list[0]
    return {
      code: match?.iataCode || null,
      latitude: match?.geoCode?.latitude ?? null,
      longitude: match?.geoCode?.longitude ?? null
    }
  } catch (err) {
    const status = err?.response?.status
    if (status === 400) {
      console.warn('getAirportCoordinates 400 BAD_REQUEST', {
        keyword,
        data: err?.response?.data,
        params: err?.config?.params
      })
      startKeywordCooldown(keyword, status)
      return { code: null, latitude: null, longitude: null }
    }
    console.warn('getAirportCoordinates failed', err?.message)
    return { code: null, latitude: null, longitude: null }
  }
}
