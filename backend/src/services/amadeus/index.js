import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const AMA_BASE_URL = 'https://test.api.amadeus.com'
const TOKEN_CACHE_KEY = 'amadeus_access_token'
const TOKEN_TTL_SECONDS = 15 * 60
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
  return {
    data: [],
    error: {
      message,
      reason,
      status
    },
    sampleData
  }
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
  if (!keyword || String(keyword).trim().length < 2) {
    return []
  }
  const token = await getAccessToken()
  const response = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
    headers: { Authorization: `Bearer ${token}` },
    params: {
      subType,
      keyword: String(keyword).trim(),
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
  if (!airportCode) return { cityCode: null }
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        subType: 'AIRPORT',
        keyword: airportCode,
        'page[limit]': 5
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const match = list.find(item => String(item.iataCode).toUpperCase() === String(airportCode).toUpperCase()) || list[0]
    const cityCode = match?.address?.cityCode || null
    return { cityCode, raw: match }
  } catch (err) {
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
    const reason = status === 401 ? 'AUTH_ERROR' : status === 404 ? 'NOT_FOUND' : 'AMADEUS_ERROR'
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
      reason: 'AMADEUS_ERROR',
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
    const reason = status === 401 ? 'AUTH_ERROR' : status === 404 ? 'NOT_FOUND' : 'AMADEUS_ERROR'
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
      reason: 'AMADEUS_ERROR',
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

/**
 * 통합 호텔 조회: 공항 코드 -> 도시 코드 -> 호텔 IDs -> 오퍼 조회/변환
 * @param {Object} params
 * @param {string} params.airportCode
 * @param {string} params.checkInDate
 * @param {string} params.checkOutDate
 * @param {number} params.adults
 * @param {number} [params.limit=50]
 * @returns {Promise<Array<{hotelId:string,name:string,city:string,latitude?:number,longitude?:number,rating?:number,price:number,checkInDate?:string,checkOutDate?:string,raw?:any}>>}
 */
export async function unifiedHotelSearch ({ airportCode, checkInDate, checkOutDate, adults = 1, limit = 50 }) {
  const airport = (airportCode || '').toUpperCase()
  const { cityCode: resolvedCityCode } = await resolveCityCodeFromAirport(airport)
  // 공항 → 도시 코드 매핑 실패 시 수동 fallback 매핑 적용
  const cityCode = (resolvedCityCode || AIRPORT_TO_CITY_FALLBACK[airport] || '').toUpperCase() || null
  const effectiveCityOrAirport = cityCode || airport || null
  if (!effectiveCityOrAirport) {
    return buildFallbackResult({
      message: '도시 코드 매핑에 실패했습니다. 다른 공항이나 도시를 선택해 주세요.',
      reason: 'CITY_CODE_NOT_FOUND',
      status: 502,
      cityCode,
      checkInDate,
      checkOutDate
    })
  }

  // 1차: Hotel List API -> 호텔 IDs -> 오퍼
  let hotelIdsResult = []
  try {
    hotelIdsResult = await fetchHotelIdsByCity({
      cityCode: cityCode || effectiveCityOrAirport,
      limit,
      checkInDate,
      checkOutDate
    })
  } catch (e) {
    console.warn('unifiedHotelSearch fetchHotelIdsByCity failed', e?.message)
  }

  const normalizedHotelIds = unwrapHotelResult(hotelIdsResult)
  if (normalizedHotelIds.error) {
    return normalizedHotelIds
  }

  if (normalizedHotelIds.data.length) {
    try {
      const offers = await fetchHotelOffersByIds({ hotelIds: normalizedHotelIds.data, checkInDate, checkOutDate, adults })
      return { data: mapOffersToHotels({ offers, cityCode }) }
    } catch (err) {
      console.warn('unifiedHotelSearch offers path failed', err?.message)
    }
  }

  // 2차 Fallback: 직접 /v2/shopping/hotel-offers 를 cityCode(공항 코드 가능)로 호출
  try {
    const direct = await fetchHotels({ cityCode: cityCode || effectiveCityOrAirport, checkInDate, checkOutDate, guests: adults })
    const dataArr = Array.isArray(direct?.data) ? direct.data : []
    if (dataArr.length) {
      return { data: mapOffersToHotels({ offers: dataArr, cityCode }) }
    }
    return buildFallbackResult({
      message: '호텔 검색 결과가 없습니다. 날짜 또는 지역을 변경해 보세요.',
      reason: 'NO_HOTEL_DATA',
      status: 503,
      cityCode,
      checkInDate,
      checkOutDate
    })
  } catch (err) {
    const status = err?.response?.status || 500
    const reason = status === 401 ? 'AUTH_ERROR' : status === 404 ? 'NOT_FOUND' : 'AMADEUS_ERROR'
    console.warn('unifiedHotelSearch direct hotel-offers fallback failed', err?.message)
    return buildFallbackResult({
      message: '실시간 숙소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      reason,
      status,
      cityCode,
      checkInDate,
      checkOutDate
    })
  }
}

/**
 * 좌표를 이용해 근처 공항을 찾은 뒤 통합 호텔 검색 실행
 * Amadeus Airports by Geolocation API 사용
 * @param {Object} params
 * @param {number} params.lat
 * @param {number} params.lng
 * @param {string} params.checkInDate
 * @param {string} params.checkOutDate
 * @param {number} [params.adults=1]
 * @param {number} [params.limit=50]
 * @param {number} [params.radiusKm=50] - 공항 탐색 반경 (킬로미터)
 */
export async function unifiedHotelSearchByCoords ({ lat, lng, checkInDate, checkOutDate, adults = 1, limit = 50, radiusKm = 10 }) {
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return buildFallbackResult({
      message: '좌표 정보가 필요합니다.',
      reason: 'INVALID_COORDS',
      status: 400,
      checkInDate,
      checkOutDate
    })
  }
  // 1) 위경도 기반으로 직접 호텔 ID 조회 후 오퍼 조회
  try {
    const hotelIds = await fetchHotelIdsByGeocode({ lat, lng, radiusKm, limit, checkInDate, checkOutDate })
    const normalizedHotelIds = unwrapHotelResult(hotelIds)
    if (normalizedHotelIds.error) {
      return normalizedHotelIds
    }
    if (normalizedHotelIds.data.length) {
      const offers = await fetchHotelOffersByIds({ hotelIds: normalizedHotelIds.data, checkInDate, checkOutDate, adults })
      return { data: mapOffersToHotels({ offers }) }
    }
  } catch (err) {
    console.warn('unifiedHotelSearchByCoords geocode path failed', err?.message)
  }

  // 2) Fallback: 근처 공항 찾고 공항 코드 경유 통합 로직 활용
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations/airports`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        latitude: lat,
        longitude: lng,
        radius: Math.max(radiusKm, 10),
        'page[limit]': 5
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const first = list[0]
    const airportCode = first?.iataCode || null
    if (!airportCode) {
      return buildFallbackResult({
        message: '근처 공항을 찾을 수 없습니다.',
        reason: 'AIRPORT_NOT_FOUND',
        status: 404,
        checkInDate,
        checkOutDate
      })
    }
    return unifiedHotelSearch({ airportCode, checkInDate, checkOutDate, adults, limit })
  } catch (err) {
    const status = err?.response?.status || 500
    const reason = status === 401 ? 'AUTH_ERROR' : status === 404 ? 'NOT_FOUND' : 'AMADEUS_ERROR'
    console.warn('unifiedHotelSearchByCoords airport fallback failed', err?.message)
    return buildFallbackResult({
      message: '숙소 검색 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      reason,
      status,
      checkInDate,
      checkOutDate
    })
  }
}

/**
 * 공항 코드로 좌표 조회 (키워드 검색 후 매칭)
 * @param {string} airportCode
 * @returns {Promise<{code:string|null, latitude:number|null, longitude:number|null}>}
 */
export async function getAirportCoordinates (airportCode) {
  if (!airportCode) return { code: null, latitude: null, longitude: null }
  const token = await getAccessToken()
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        subType: 'AIRPORT',
        keyword: airportCode,
        'page[limit]': 5
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const match = list.find(item => String(item.iataCode).toUpperCase() === String(airportCode).toUpperCase()) || list[0]
    return {
      code: match?.iataCode || null,
      latitude: match?.geoCode?.latitude ?? null,
      longitude: match?.geoCode?.longitude ?? null
    }
  } catch (err) {
    console.warn('getAirportCoordinates failed', err?.message)
    return { code: null, latitude: null, longitude: null }
  }
}
