import * as amadeusService from '../services/amadeus/index.js'
import { fetchAttractions, fetchRestaurants, fetchHotelsNearby } from '../services/google/places.js'
import { buildItinerary, ItineraryError } from '../services/google/itinerary.js'
import airports from '../data/airports.js'
import { connectPostgres } from '../utils/postgres.js'

// 주요 공항 좌표 폴백 데이터 (API 조회 실패 시 사용)
const airportCoordinateFallbacks = {
  ICN: { latitude: 37.4602, longitude: 126.4407 },
  GMP: { latitude: 37.5585, longitude: 126.7902 },
  CJU: { latitude: 33.5104, longitude: 126.4913 },
  PUS: { latitude: 35.1796, longitude: 128.9382 },
  NRT: { latitude: 35.773, longitude: 140.3929 },
  HND: { latitude: 35.5494, longitude: 139.7798 },
  FUK: { latitude: 33.5859, longitude: 130.4507 },
  KIX: { latitude: 34.4320, longitude: 135.2304 },
  TPE: { latitude: 25.0797, longitude: 121.2342 },
  DAD: { latitude: 16.0439, longitude: 108.1994 },
  BKK: { latitude: 13.6900, longitude: 100.7501 },
  JFK: { latitude: 40.6413, longitude: -73.7781 },
  LAX: { latitude: 33.9416, longitude: -118.4085 },
  LHR: { latitude: 51.4700, longitude: -0.4543 },
  SFO: { latitude: 37.6213, longitude: -122.3790 },
  CDG: { latitude: 49.0097, longitude: 2.5479 },
  SIN: { latitude: 1.3644, longitude: 103.9915 },
  HKG: { latitude: 22.3080, longitude: 113.9185 }
}

// 공항 코드로 폴백 좌표 조회
function resolveAirportFromFallback (airportCode) {
  const code = String(airportCode || '').trim().toUpperCase()
  const coords = airportCoordinateFallbacks[code]
  if (!coords) return null
  const { latitude, longitude } = coords
  return (typeof latitude === 'number' && typeof longitude === 'number')
    ? { latitude, longitude }
    : null
}

// 좌표 또는 공항 코드를 기반으로 최종 좌표 결정
async function resolveCoordinates ({ airportCode, lat, lng }) {
  const parsedLat = Number(lat)
  const parsedLng = Number(lng)
  let resolvedLat = Number.isNaN(parsedLat) ? null : parsedLat
  let resolvedLng = Number.isNaN(parsedLng) ? null : parsedLng
  let attemptedAirportLookup = false
  let airportLookupError = null

  // 좌표가 없고 공항 코드가 있는 경우 공항 위치 조회 시도
  if ((resolvedLat === null || resolvedLng === null) && airportCode) {
    attemptedAirportLookup = true
    const resolved = await amadeusAdapters.getAirportCoordinates(String(airportCode))
    if (typeof resolved?.latitude === 'number' && typeof resolved?.longitude === 'number') {
      resolvedLat = resolved.latitude
      resolvedLng = resolved.longitude
    } else {
      // API 조회 실패 시 폴백 데이터 사용
      const fallback = resolveAirportFromFallback(airportCode)
      if (fallback) {
        resolvedLat = fallback.latitude
        resolvedLng = fallback.longitude
      } else if (resolved?.error) {
        airportLookupError = resolved.error
      }
    }
  }

  return { resolvedLat, resolvedLng, attemptedAirportLookup, airportLookupError }
}

// 테스트 용이성을 위해 서비스 모듈을 어댑터 객체로 래핑
export const amadeusAdapters = { ...amadeusService }
export const googlePlaceAdapters = { fetchHotelsNearby, fetchRestaurants }

// 호텔 검색 결과 래핑 해제 및 정규화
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

// 항공권 검색 컨트롤러
export async function getFlights (req, res, next) {
  try {
    const { origin, destination, departureDate, returnDate, adults = 1 } = req.query
    const flights = await amadeusAdapters.fetchFlights({ origin, destination, departureDate, returnDate, adults })
    res.json({ data: flights })
  } catch (error) {
    next(error)
  }
}

// 호텔 검색 컨트롤러
export async function getHotels (req, res, next) {
  try {
    const { airportCode, lat, lng, radiusKm, keyword } = req.query

    // 에러 응답 헬퍼 함수
    const respondWithError = (payload) => {
      const status = payload?.status || 502
      return res.status(status).json({
        data: payload?.sampleData || [],
        sampleData: payload?.sampleData,
        error: {
          message: payload?.message || '숙소 정보를 불러오지 못했습니다.',
          reason: payload?.reason || 'UPSTREAM_ERROR',
          status
        }
      })
    }

    // 좌표 해결
    const { resolvedLat, resolvedLng, attemptedAirportLookup, airportLookupError } = await resolveCoordinates({ airportCode, lat, lng })

    if (resolvedLat === null || resolvedLng === null) {
      if (attemptedAirportLookup) {
        return respondWithError({
          message: airportLookupError?.message || '공항 위치를 조회하지 못했습니다.',
          reason: airportLookupError?.reason || 'AIRPORT_LOOKUP_FAILED',
          status: airportLookupError?.status || 502
        })
      }
      return res.status(400).json({
        data: [],
        error: {
          message: '좌표 정보가 필요합니다. 공항 코드를 제공하거나 지도에서 위치를 선택해 주세요.',
          reason: 'COORDINATES_REQUIRED',
          status: 400
        }
      })
    }

    const radiusMeters = Number.isNaN(Number(radiusKm)) ? undefined : Number(radiusKm) * 1000
    // 구글 플레이스 API를 통해 호텔 검색
    const hotels = unwrapHotelResult(await googlePlaceAdapters.fetchHotelsNearby({
      latitude: resolvedLat,
      longitude: resolvedLng,
      radius: radiusMeters,
      keyword
    }))

    if (hotels.error) {
      return respondWithError({ ...hotels.error, sampleData: hotels.sampleData })
    }

    return res.json({ data: hotels.data })
  } catch (error) {
    next(error)
  }
}

// 호텔 이름 목록 조회 컨트롤러 (초기 로딩용)
export async function getHotelNames (req, res, next) {
  try {
    const { airportCode, lat, lng, radiusKm, keyword } = req.query

    const respondWithError = (payload) => {
      const status = payload?.status || 502
      return res.status(status).json({
        data: payload?.sampleData || [],
        sampleData: payload?.sampleData,
        error: {
          message: payload?.message || '숙소 정보를 불러오지 못했습니다.',
          reason: payload?.reason || 'UPSTREAM_ERROR',
          status
        }
      })
    }

    const { resolvedLat, resolvedLng, attemptedAirportLookup, airportLookupError } = await resolveCoordinates({ airportCode, lat, lng })

    if (resolvedLat === null || resolvedLng === null) {
      if (attemptedAirportLookup) {
        return respondWithError({
          message: airportLookupError?.message || '공항 위치를 조회하지 못했습니다.',
          reason: airportLookupError?.reason || 'AIRPORT_LOOKUP_FAILED',
          status: airportLookupError?.status || 502
        })
      }
      return res.json({ data: [] })
    }

    const radiusMeters = Number.isNaN(Number(radiusKm)) ? undefined : Number(radiusKm) * 1000
    const response = unwrapHotelResult(await googlePlaceAdapters.fetchHotelsNearby({
      latitude: resolvedLat,
      longitude: resolvedLng,
      radius: radiusMeters,
      keyword
    }))

    const list = response.error ? response.sampleData || [] : response.data
    // 이름만 추출하여 반환
    const names = Array.isArray(list) ? list.map(i => i?.name).filter(Boolean) : []
    if (response.error) {
      return respondWithError({ ...response.error, sampleData: list })
    }
    res.json({ data: names })
  } catch (error) {
    next(error)
  }
}

// 관광지 검색 컨트롤러
export async function getAttractions (req, res, next) {
  try {
    const { location, radius = 5000, keyword, airportCode, lat, lng } = req.query

    const respondWithError = (payload) => {
      const status = payload?.status || 502
      return res.status(status).json({
        data: payload?.sampleData || [],
        sampleData: payload?.sampleData,
        error: {
          message: payload?.message || '관광지 정보를 불러오지 못했습니다.',
          reason: payload?.reason || 'UPSTREAM_ERROR',
          status
        }
      })
    }

    let resolvedLat = null
    let resolvedLng = null

    // location 파라미터 파싱 (lat,lng 문자열)
    if (typeof location === 'string') {
      const [latStr, lngStr] = location.split(',').map(v => v.trim())
      const latNum = Number(latStr)
      const lngNum = Number(lngStr)
      resolvedLat = Number.isFinite(latNum) ? latNum : null
      resolvedLng = Number.isFinite(lngNum) ? lngNum : null
    }

    // location 파라미터가 없으면 공항 코드나 개별 lat/lng 파라미터 사용
    if (resolvedLat === null || resolvedLng === null) {
      const coordResult = await resolveCoordinates({ airportCode, lat, lng })
      resolvedLat = coordResult.resolvedLat
      resolvedLng = coordResult.resolvedLng
      if ((resolvedLat === null || resolvedLng === null) && coordResult.attemptedAirportLookup) {
        return respondWithError({
          message: coordResult.airportLookupError?.message || '공항 위치를 조회하지 못했습니다.',
          reason: coordResult.airportLookupError?.reason || 'AIRPORT_LOOKUP_FAILED',
          status: coordResult.airportLookupError?.status || 502
        })
      }
    }

    if (resolvedLat === null || resolvedLng === null) {
      return res.status(400).json({
        data: [],
        error: {
          message: '좌표 정보가 필요합니다.',
          reason: 'COORDINATES_REQUIRED',
          status: 400
        }
      })
    }

    // 구글 플레이스 API를 통해 관광지 검색
    const response = await fetchAttractions({
      latitude: resolvedLat,
      longitude: resolvedLng,
      radius: Number(radius),
      keyword
    })

    if (response?.error) {
      return respondWithError(response.error)
    }

    const list = Array.isArray(response?.data) ? response.data : []
    res.json({ data: list })
  } catch (error) {
    next(error)
  }
}

// 식당 검색 컨트롤러
export async function getRestaurants (req, res, next) {
  try {
    const { location, radius = 5000, keyword, airportCode, lat, lng, category, smoking, lateNight } = req.query

    const respondWithError = (payload) => {
      const status = payload?.status || 502
      return res.status(status).json({
        data: payload?.sampleData || [],
        sampleData: payload?.sampleData,
        error: {
          message: payload?.message || '식당 정보를 불러오지 못했습니다.',
          reason: payload?.reason || 'UPSTREAM_ERROR',
          status
        }
      })
    }

    let resolvedLat = null
    let resolvedLng = null

    if (typeof location === 'string') {
      const [latStr, lngStr] = location.split(',').map(v => v.trim())
      const latNum = Number(latStr)
      const lngNum = Number(lngStr)
      resolvedLat = Number.isFinite(latNum) ? latNum : null
      resolvedLng = Number.isFinite(lngNum) ? lngNum : null
    }

    if (resolvedLat === null || resolvedLng === null) {
      const coordResult = await resolveCoordinates({ airportCode, lat, lng })
      resolvedLat = coordResult.resolvedLat
      resolvedLng = coordResult.resolvedLng
      if ((resolvedLat === null || resolvedLng === null) && coordResult.attemptedAirportLookup) {
        return respondWithError({
          message: coordResult.airportLookupError?.message || '공항 위치를 조회하지 못했습니다.',
          reason: coordResult.airportLookupError?.reason || 'AIRPORT_LOOKUP_FAILED',
          status: coordResult.airportLookupError?.status || 502
        })
      }
    }

    if (resolvedLat === null || resolvedLng === null) {
      return res.status(400).json({
        data: [],
        error: {
          message: '좌표 정보가 필요합니다.',
          reason: 'COORDINATES_REQUIRED',
          status: 400
        }
      })
    }

    // 구글 플레이스 API를 통해 식당 검색
    const response = await googlePlaceAdapters.fetchRestaurants({
      latitude: resolvedLat,
      longitude: resolvedLng,
      radius: Number(radius),
      keyword,
      category,
      smoking,
      lateNight
    })

    if (response?.error) {
      return respondWithError(response.error)
    }

    const list = Array.isArray(response?.data) ? response.data : []
    res.json({ data: list })
  } catch (error) {
    next(error)
  }
}

// AI 일정 생성 컨트롤러
export async function createItinerary (req, res, next) {
  try {
    console.log('[createItinerary] Request received')
    // AI 서비스를 통해 일정 생성
    const result = await buildItinerary(req.body)
    res.json({ data: result })
  } catch (error) {
    console.error('[createItinerary] Error:', error)
    if (error instanceof ItineraryError) {
      return res.status(error.status).json({
        error: { message: error.message, code: error.code, details: error.details },
        data: null
      })
    }
    next(error)
  }
}

// 공항 검색 컨트롤러
export async function getAirports (req, res, next) {
  try {
    const q = String(req.query.q || '').trim()
    // 기본값: 정적 공항 데이터 사용
    let list = airports

    // 검색어가 2자 이상이면 Amadeus API를 통해 실시간 검색 시도
    if (q.length >= 2) {
      try {
        const items = await amadeusAdapters.searchAirports({ keyword: q, subType: 'AIRPORT,CITY', pageLimit: 25 })
        if (items?.length) {
          list = items
          // 검색된 공항 정보를 DB에 비동기 캐싱 (실패 시 무시)
          ;(async () => {
            try {
              const pg = await connectPostgres()
              await pg.query(`CREATE TABLE IF NOT EXISTS airports (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                city TEXT,
                country TEXT
              )`)
              const upsertSQL = `INSERT INTO airports(code,name,city,country)
                                 VALUES($1,$2,$3,$4)
                                 ON CONFLICT (code) DO UPDATE SET
                                   name = EXCLUDED.name,
                                   city = EXCLUDED.city,
                                   country = EXCLUDED.country`
              for (const a of items) {
                await pg.query(upsertSQL, [a.code, a.name, a.city || null, a.country || null])
              }
            } catch (_) {}
          })()
        }
      } catch (err) {
        // Amadeus 검색 실패 시 로그만 남기고 정적 데이터 반환
        console.warn('getAirports: amadeus search failed', err?.message)
      }
    }

    res.json({ data: list })
  } catch (error) {
    next(error)
  }
}

// 공항 위치 정보 조회 컨트롤러
export async function getAirportLocation (req, res, next) {
  try {
    const code = String(req.query.code || '').trim().toUpperCase()
    if (!code) return res.json({ data: null })

    // Amadeus API를 통해 공항 좌표 조회
    let info = await amadeusAdapters.getAirportCoordinates(code)

    // API 조회 실패 또는 좌표 누락 시 폴백 데이터 사용
    if (!info || typeof info.latitude !== 'number' || typeof info.longitude !== 'number') {
      const fallback = resolveAirportFromFallback(code)
      if (fallback) {
        info = {
          code,
          latitude: fallback.latitude,
          longitude: fallback.longitude,
          source: 'fallback'
        }
      }
    }

    res.json({ data: info })
  } catch (error) {
    next(error)
  }
}
