import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const AMA_BASE_URL = 'https://test.api.amadeus.com'
const TOKEN_CACHE_KEY = 'amadeus_access_token'
const TOKEN_TTL_SECONDS = 15 * 60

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
export async function fetchHotelIdsByCity (cityCode, limit = 50) {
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
    console.warn('fetchHotelIdsByCity failed', err?.message)
    return []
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
  const { cityCode } = await resolveCityCodeFromAirport(airportCode)
  if (!cityCode) return []
  const hotelIds = await fetchHotelIdsByCity(cityCode, limit)
  if (!hotelIds.length) return []
  const offers = await fetchHotelOffersByIds({ hotelIds, checkInDate, checkOutDate, adults })
  return offers.map(item => {
    const hotel = item.hotel || {}
    const firstOffer = Array.isArray(item.offers) ? item.offers[0] : null
    const price = Number(firstOffer?.price?.total || firstOffer?.price?.base || 0)
    return {
      hotelId: hotel.hotelId || hotel.chainCode || '',
      name: hotel.name || '',
      city: hotel.address?.cityName || cityCode,
      latitude: hotel.latitude,
      longitude: hotel.longitude,
      rating: hotel.rating ? Number(hotel.rating) : undefined,
      price,
      checkInDate: firstOffer?.checkInDate,
      checkOutDate: firstOffer?.checkOutDate,
      raw: item
    }
  })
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
export async function unifiedHotelSearchByCoords ({ lat, lng, checkInDate, checkOutDate, adults = 1, limit = 50, radiusKm = 50 }) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return []
  const token = await getAccessToken()
  let airportCode = null
  try {
    const res = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations/airports`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        latitude: lat,
        longitude: lng,
        radius: radiusKm,
        'page[limit]': 5
      }
    })
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    // 가장 가까운(첫번째) 공항 선택
    const first = list[0]
    airportCode = first?.iataCode || null
  } catch (err) {
    console.warn('unifiedHotelSearchByCoords airport lookup failed', err?.message)
    return []
  }
  if (!airportCode) return []
  return unifiedHotelSearch({ airportCode, checkInDate, checkOutDate, adults, limit })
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
