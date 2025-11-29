import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const AMA_BASE_URL = 'https://test.api.amadeus.com'
const TOKEN_CACHE_KEY = 'amadeus_access_token'
const TOKEN_TTL_SECONDS = 15 * 60
const AIRPORT_KEYWORD_PATTERN = /^[A-Za-z0-9]{3,10}$/
const AIRPORT_KEYWORD_COOLDOWN_MS = 5 * 60 * 1000
// 일부 공항 코드를 해당 도시(아이애타 City Code)로 매핑하는 보조 테이블 (테스트 환경 호텔 404 회피)
const AIRPORT_TO_CITY_FALLBACK = {
  NRT: 'TYO',
  HND: 'TYO',
  CDG: 'PAR',
  ORY: 'PAR',
  JFK: 'NYC',
  LGA: 'NYC',
  EWR: 'NYC',
  LHR: 'LON',
  LGW: 'LON'
}

const SAMPLE_HOTELS = [
  {
    hotelId: 'SAMPLE_HOTEL_1',
    name: '샘플 하버 뷰 호텔',
    city: 'Sample City',
    latitude: 37.5665,
    longitude: 126.978,
    rating: 4.2,
    price: 180,
    currency: 'USD'
  },
  {
    hotelId: 'SAMPLE_HOTEL_2',
    name: '샘플 시티 센터 호텔',
    city: 'Sample City',
    latitude: 34.0522,
    longitude: -118.2437,
    rating: 4.0,
    price: 145,
    currency: 'USD'
  },
  {
    hotelId: 'SAMPLE_HOTEL_3',
    name: '샘플 공항 인근 호텔',
    city: 'Sample City',
    latitude: 35.6895,
    longitude: 139.6917,
    rating: 3.8,
    price: 110,
    currency: 'USD'
  }
]

function mapOffersToHotels ({ offers, cityCode }) {
  return offers.map(item => {
    const hotel = item.hotel || {}
    const firstOffer = Array.isArray(item.offers) ? item.offers[0] : null
    const price = Number(firstOffer?.price?.total || firstOffer?.price?.base || 0)
    const currency = String(firstOffer?.price?.currency || '').toUpperCase() || null
    return {
      hotelId: hotel.hotelId || hotel.chainCode || '',
      name: hotel.name || '',
      city: hotel.address?.cityName || cityCode || '',
      latitude: hotel.latitude,
      longitude: hotel.longitude,
      rating: hotel.rating ? Number(hotel.rating) : undefined,
      price,
      currency,
      checkInDate: firstOffer?.checkInDate,
      checkOutDate: firstOffer?.checkOutDate,
      raw: item
    }
  })
}

function buildSampleHotels ({ cityCode, checkInDate, checkOutDate }) {
  return SAMPLE_HOTELS.map(item => ({
    ...item,
    city: cityCode || item.city,
    checkInDate: checkInDate || item.checkInDate,
    checkOutDate: checkOutDate || item.checkOutDate
  }))
}

function buildFallbackResult ({ message, reason, status = 503, cityCode, checkInDate, checkOutDate, includeSample = true }) {
  const sampleData = includeSample ? buildSampleHotels({ cityCode, checkInDate, checkOutDate }) : []
  const mappedReason = typeof reason === 'undefined' || reason === null ? status : reason
  return {
    data: [],
    error: {
      message,
      reason: mappedReason,
      status
    },
    sampleData
  }
}

const airportKeywordCooldown = new Map()

function normalizeAirportKeyword (airportCode) {
  if (typeof airportCode !== 'string') return null
  const keyword = airportCode.trim().toUpperCase()
  if (!keyword || !AIRPORT_KEYWORD_PATTERN.test(keyword)) return null
  return keyword
}

function isKeywordUnderCooldown (keyword) {
  const expiresAt = airportKeywordCooldown.get(keyword)
  if (!expiresAt) return false
  if (Date.now() > expiresAt) {
    airportKeywordCooldown.delete(keyword)
    return false
  }
  return true
}

function startKeywordCooldown (keyword, reason) {
  const expiresAt = Date.now() + AIRPORT_KEYWORD_COOLDOWN_MS
  airportKeywordCooldown.set(keyword, expiresAt)
  console.warn('airport keyword added to cooldown', { keyword, reason, until: new Date(expiresAt).toISOString() })
}

function unwrapHotelResult (result) {
  if (Array.isArray(result)) {
    return { data: result, error: null, sampleData: [] }
  }
  return {
    data: Array.isArray(result?.data) ? result.data : [],
    error: result?.error || null,
    sampleData: Array.isArray(result?.sampleData) ? result.sampleData : []
  }
}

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
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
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
      }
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
    params
  })

  return response.data
}

export async function fetchHotels ({ cityCode, checkInDate, checkOutDate, guests }) {
  const token = await getAccessToken()
  try {
    const response = await axios.get(`${AMA_BASE_URL}/v2/shopping/hotel-offers`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        cityCode,
        checkInDate,
        checkOutDate,
        adults: guests
      }
    })
    return response.data
  } catch (err) {
    // Amadeus 테스트 환경에서 지원 안 되는 city/airport code 또는 날짜 조합이면 404 발생 가능
    if (err?.response?.status === 404) {
      console.warn('fetchHotels 404 NOT_FOUND for cityCode', cityCode, '-> returning empty list')
      return { data: [] }
    }
    console.warn('fetchHotels failed', err?.message)
    throw err
  }
}

// --- 추가 호텔 관련 고급 조회 유틸 ---

/**
 * 공항 코드(IATA)로 도시 코드를 얻는다. (AIRPORT 검색 1건 우선)
 * @param {string} airportCode
 * @returns {Promise<{cityCode:string|null, raw?:any}>}
 */
export async function resolveCityCodeFromAirport (airportCode) {
  const keyword = normalizeAirportKeyword(airportCode)
  if (!keyword) {
    console.warn('resolveCityCodeFromAirport skipped due to invalid airport keyword', { airportCode })
    return { cityCode: null }
  }
  if (isKeywordUnderCooldown(keyword)) {
    console.warn('resolveCityCodeFromAirport skipped due to cooldown', { keyword })
    return { cityCode: null }
  }
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        subType: 'AIRPORT',
        keyword,
        'page[limit]': 5
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const match = list.find(item => String(item.iataCode).toUpperCase() === keyword) || list[0]
    const cityCode = match?.address?.cityCode || null
    const lat = match?.geoCode?.latitude ?? null
    const lng = match?.geoCode?.longitude ?? null
    return { cityCode, lat, lng, raw: match }
  } catch (err) {
    const status = err?.response?.status
    if (status === 400) {
      console.warn('resolveCityCodeFromAirport 400 BAD_REQUEST', {
        keyword,
        data: err?.response?.data,
        params: err?.config?.params
      })
      startKeywordCooldown(keyword, status)
      return { cityCode: null }
    }
    console.warn('resolveCityCodeFromAirport failed', err?.message)
    return { cityCode: null }
  }
}

/**
 * 도시 코드로 호텔 ID 목록 조회 (Hotel List API)
 * @param {string} cityCode
 * @param {number} limit
 * @returns {Promise<string[]>}
 */
export async function fetchHotelIdsByCity ({ cityCode, limit = 50, checkInDate, checkOutDate }) {
  if (!cityCode) return []
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations/hotels/by-city`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        cityCode,
        'page[limit]': Math.min(limit, 100)
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    return list
      .map(h => h?.hotelId)
      .filter(id => typeof id === 'string' && id.trim())
  } catch (err) {
    const status = err?.response?.status || 503
    const reason = status
    if (status >= 400 && status < 600) {
      console.warn('fetchHotelIdsByCity failed', reason, err?.message)
      return buildFallbackResult({
        message: '숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
        reason,
        status,
        cityCode,
        checkInDate,
        checkOutDate
      })
    }
    console.warn('fetchHotelIdsByCity failed', err?.message)
    return buildFallbackResult({
      message: '숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      reason: status,
      status,
      cityCode,
      checkInDate,
      checkOutDate
    })
  }
}

/**
 * 위/경도로 호텔 ID 목록 조회 (Hotel List by Geocode)
 * @param {Object} options
 * @param {number} options.lat
 * @param {number} options.lng
 * @param {number} [options.radiusKm=10]
 * @param {number} [options.limit=50]
 * @returns {Promise<string[]>}
 */
export async function fetchHotelIdsByGeocode ({ lat, lng, radiusKm = 10, limit = 50, checkInDate, checkOutDate }) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return []
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations/hotels/by-geocode`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        latitude: lat,
        longitude: lng,
        radius: radiusKm,
        'page[limit]': Math.min(limit, 100)
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    return list
      .map(h => h?.hotelId)
      .filter(id => typeof id === 'string' && id.trim())
  } catch (err) {
    const status = err?.response?.status || 503
    const reason = status
    if (status >= 400 && status < 600) {
      console.warn('fetchHotelIdsByGeocode failed', reason, err?.message)
      return buildFallbackResult({
        message: '주변 숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
        reason,
        status,
        checkInDate,
        checkOutDate
      })
    }
    console.warn('fetchHotelIdsByGeocode failed', err?.message)
    return buildFallbackResult({
      message: '주변 숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      reason: status,
      status,
      checkInDate,
      checkOutDate
    })
  }
}

/**
 * 여러 호텔 ID에 대한 오퍼/가격 조회 (chunk 처리)
 * @param {Object} options
 * @param {string[]} options.hotelIds
 * @param {string} options.checkInDate
 * @param {string} options.checkOutDate
 * @param {number} options.adults
 * @returns {Promise<Array<Object>>} Raw offers items
 */
export async function fetchHotelOffersByIds ({ hotelIds, checkInDate, checkOutDate, adults = 1 }) {
  if (!Array.isArray(hotelIds) || !hotelIds.length) return []
  const token = await getAccessToken()
  const chunks = []
  const size = 100 // 안전하게 100개 단위 (API 문서 최대 200 권장)
  for (let i = 0; i < hotelIds.length; i += size) {
    chunks.push(hotelIds.slice(i, i + size))
  }
  const all = []
  for (const group of chunks) {
    try {
      const res = await axios.get(`${AMA_BASE_URL}/v2/shopping/hotel-offers`, {
        headers: { Authorization: `Bearer ${token}` },
        params: {
          hotelIds: group.join(','),
          checkInDate,
          checkOutDate,
          adults
        }
      })
      const list = Array.isArray(res.data?.data) ? res.data.data : []
      all.push(...list)
    } catch (err) {
      console.warn('fetchHotelOffersByIds chunk failed', err?.message)
    }
  }
  return all
}

function normalizeSort (sort) {
  const upper = String(sort || '').toUpperCase()
  if (upper === 'PRICE' || upper === 'REVIEW') return upper
  if (upper === 'RATINGDESC') return 'REVIEW'
  if (upper === 'PRICEASC' || upper === 'PRICEDESC') return 'PRICE'
  return undefined
}

async function searchHotelOffersV3 ({
  airportCode,
  cityCode,
  lat,
  lng,
  checkInDate,
  checkOutDate,
  adults = 1,
  radiusKm = 10,
  sort,
  keyword
}) {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/
  const normalizedCityCodeInput = cityCode ? String(cityCode).toUpperCase() : ''
  if (!datePattern.test(checkInDate) || !datePattern.test(checkOutDate)) {
    return buildFallbackResult({
      message: '체크인/체크아웃 날짜 형식이 올바르지 않습니다. YYYY-MM-DD 형식으로 입력해 주세요.',
      reason: 400,
      status: 400,
      cityCode: normalizedCityCodeInput || null,
      checkInDate,
      checkOutDate
    })
  }

  const parsedCheckIn = new Date(checkInDate)
  const parsedCheckOut = new Date(checkOutDate)
  if (Number.isNaN(parsedCheckIn.getTime()) || Number.isNaN(parsedCheckOut.getTime())) {
    return buildFallbackResult({
      message: '체크인/체크아웃 날짜를 해석하지 못했습니다. 날짜를 다시 입력해 주세요.',
      reason: 400,
      status: 400,
      cityCode: normalizedCityCodeInput || null,
      checkInDate,
      checkOutDate
    })
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const maxDate = new Date(today)
  maxDate.setFullYear(today.getFullYear() + 1)
  const maxDateString = maxDate.toISOString().slice(0, 10)

  if (parsedCheckIn < today) {
    return buildFallbackResult({
      message: '체크인 날짜는 오늘 이후여야 합니다.',
      reason: 400,
      status: 400,
      cityCode: normalizedCityCodeInput || null,
      checkInDate,
      checkOutDate
    })
  }

  if (parsedCheckOut <= parsedCheckIn) {
    return buildFallbackResult({
      message: '체크아웃 날짜는 체크인 이후 날짜로 설정해 주세요.',
      reason: 400,
      status: 400,
      cityCode: normalizedCityCodeInput || null,
      checkInDate,
      checkOutDate
    })
  }

  if (parsedCheckIn > maxDate || parsedCheckOut > maxDate) {
    return buildFallbackResult({
      message: `체크인/체크아웃 날짜는 오늘로부터 1년(${maxDateString}) 이내로 입력해 주세요.`,
      reason: 400,
      status: 400,
      cityCode: normalizedCityCodeInput || null,
      checkInDate,
      checkOutDate
    })
  }

  const normalizedSort = normalizeSort(sort)
  const params = {
    checkInDate,
    checkOutDate,
    adults
  }

  let normalizedCityCode = normalizedCityCodeInput
  let resolvedLat = typeof lat === 'number' ? lat : null
  let resolvedLng = typeof lng === 'number' ? lng : null

  if (!normalizedCityCode && airportCode) {
    const airport = String(airportCode || '').toUpperCase()
    const resolved = await resolveCityCodeFromAirport(airport)
    normalizedCityCode = (resolved.cityCode || AIRPORT_TO_CITY_FALLBACK[airport] || '').toUpperCase() || ''
    if (resolvedLat === null && typeof resolved.lat === 'number') resolvedLat = resolved.lat
    if (resolvedLng === null && typeof resolved.lng === 'number') resolvedLng = resolved.lng
  }

  const hasCoords = typeof resolvedLat === 'number' && typeof resolvedLng === 'number'
  if (hasCoords) {
    params.latitude = resolvedLat
    params.longitude = resolvedLng
    params.radius = radiusKm
  } else if (normalizedCityCode) {
    params.cityCode = normalizedCityCode
  }
  if (normalizedSort) {
    params.sort = normalizedSort
  }

  if (params.cityCode || (params.latitude && params.longitude)) {
    try {
      const token = await getAccessToken()
      const res = await axios.get(`${AMA_BASE_URL}/v3/shopping/hotel-offers`, {
        headers: { Authorization: `Bearer ${token}` },
        params
      })
      const list = Array.isArray(res.data?.data) ? res.data.data : []
      if (list.length) {
        let mapped = mapOffersToHotels({ offers: list, cityCode: normalizedCityCode })
        if (keyword) {
          const lower = String(keyword).toLowerCase()
          mapped = mapped.filter(item => `${item.name || ''} ${item.city || ''}`.toLowerCase().includes(lower))
        }
        return { data: mapped }
      }
    } catch (err) {
      const status = err?.response?.status || 500
      if (status >= 400 && status < 500) {
        console.warn('searchHotelOffersV3 failed with 4xx', { status, data: err?.response?.data, params })
      } else {
        console.warn('searchHotelOffersV3 failed', err?.message)
      }
      return buildFallbackResult({
        message: '숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
        reason: status,
        status,
        cityCode: normalizedCityCode || null,
        checkInDate,
        checkOutDate
      })
    }
  }

  if (typeof resolvedLat === 'number' && typeof resolvedLng === 'number') {
    try {
      const hotelIds = await fetchHotelIdsByGeocode({
        lat: resolvedLat,
        lng: resolvedLng,
        radiusKm,
        checkInDate,
        checkOutDate
      })
      const normalizedHotelIds = unwrapHotelResult(hotelIds)
      if (normalizedHotelIds.error) return normalizedHotelIds
      if (normalizedHotelIds.data.length) {
        const offers = await fetchHotelOffersByIds({ hotelIds: normalizedHotelIds.data, checkInDate, checkOutDate, adults })
        if (offers.length) {
          let mapped = mapOffersToHotels({ offers, cityCode: normalizedCityCode })
          if (keyword) {
            const lower = String(keyword).toLowerCase()
            mapped = mapped.filter(item => `${item.name || ''} ${item.city || ''}`.toLowerCase().includes(lower))
          }
          return { data: mapped }
        }
      }
    } catch (err) {
      console.warn('searchHotelOffersV3 geocode fallback failed', err?.message)
    }
  }

  return buildFallbackResult({
    message: '호텔 검색 결과가 없습니다. 날짜 또는 지역을 변경해 보세요.',
    reason: 404,
    status: 404,
    cityCode: normalizedCityCode || null,
    checkInDate,
    checkOutDate
  })
}

/**
 * 통합 호텔 조회: 공항 코드/도시 코드/좌표 기반 v3 호텔 검색 + Hotel List v1 반경 fallback
 * @param {Object} params
 * @param {string} params.airportCode
 * @param {string} params.checkInDate
 * @param {string} params.checkOutDate
 * @param {number} params.adults
 * @param {number} [params.limit=50]
 * @returns {Promise<Array<{hotelId:string,name:string,city:string,latitude?:number,longitude?:number,rating?:number,price:number,checkInDate?:string,checkOutDate?:string,raw?:any}>>}
 */
export async function unifiedHotelSearch ({ airportCode, checkInDate, checkOutDate, adults = 1, limit = 50, sort, radiusKm = 10, keyword }) {
  const result = await searchHotelOffersV3({ airportCode, checkInDate, checkOutDate, adults, radiusKm, sort, keyword })
  return result
}

/**
 * 좌표를 이용한 통합 호텔 검색 (v3 기반)
 */
export async function unifiedHotelSearchByCoords ({ lat, lng, checkInDate, checkOutDate, adults = 1, limit = 50, radiusKm = 10, sort, keyword }) {
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return buildFallbackResult({
      message: '좌표 정보가 필요합니다.',
      reason: 400,
      status: 400,
      checkInDate,
      checkOutDate
    })
  }
  return searchHotelOffersV3({ lat, lng, checkInDate, checkOutDate, adults, radiusKm, sort, keyword })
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
      }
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
