import * as amadeusService from '../services/amadeus/index.js'
import { fetchAttractions, fetchRestaurants, fetchHotelsNearby } from '../services/google/places.js'
import { buildItinerary } from '../services/openai/itinerary.js'
import airports from '../data/airports.js'
import { connectPostgres } from '../utils/postgres.js'

// 테스트에서 주입할 수 있도록 어댑터 레이어를 분리
export const amadeusAdapters = { ...amadeusService }
export const googlePlaceAdapters = { fetchHotelsNearby }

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

export async function getFlights (req, res, next) {
  try {
    const { origin, destination, departureDate, returnDate, adults = 1 } = req.query
    const flights = await amadeusAdapters.fetchFlights({ origin, destination, departureDate, returnDate, adults })
    res.json({ data: flights })
  } catch (error) {
    next(error)
  }
}

export async function getHotels (req, res, next) {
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

    const parsedLat = Number(lat)
    const parsedLng = Number(lng)
    let resolvedLat = Number.isNaN(parsedLat) ? null : parsedLat
    let resolvedLng = Number.isNaN(parsedLng) ? null : parsedLng

    if ((resolvedLat === null || resolvedLng === null) && airportCode) {
      const resolved = await amadeusAdapters.getAirportCoordinates(String(airportCode))
      if (typeof resolved?.latitude === 'number' && typeof resolved?.longitude === 'number') {
        resolvedLat = resolved.latitude
        resolvedLng = resolved.longitude
      }
    }

    if (resolvedLat === null || resolvedLng === null) {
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

// 간단 이름 전용 조회: 초기에 키워드 없이 좌표/공항 기반으로 호텔 이름 목록만 반환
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

    const parsedLat = Number(lat)
    const parsedLng = Number(lng)
    let resolvedLat = Number.isNaN(parsedLat) ? null : parsedLat
    let resolvedLng = Number.isNaN(parsedLng) ? null : parsedLng

    if ((resolvedLat === null || resolvedLng === null) && airportCode) {
      const resolved = await amadeusAdapters.getAirportCoordinates(String(airportCode))
      if (typeof resolved?.latitude === 'number' && typeof resolved?.longitude === 'number') {
        resolvedLat = resolved.latitude
        resolvedLng = resolved.longitude
      }
    }

    if (resolvedLat === null || resolvedLng === null) {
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
    const names = Array.isArray(list) ? list.map(i => i?.name).filter(Boolean) : []
    if (response.error) {
      return respondWithError({ ...response.error, sampleData: list })
    }
    res.json({ data: names })
  } catch (error) {
    next(error)
  }
}

export async function getAttractions (req, res, next) {
  try {
    const { location, radius = 5000, keyword } = req.query
    const attractions = await fetchAttractions({ location, radius, keyword })
    res.json({ data: attractions })
  } catch (error) {
    next(error)
  }
}

export async function getRestaurants (req, res, next) {
  try {
    const { location, radius = 5000, keyword } = req.query
    const restaurants = await fetchRestaurants({ location, radius, keyword })
    res.json({ data: restaurants })
  } catch (error) {
    next(error)
  }
}

export async function createItinerary (req, res, next) {
  try {
    const itinerary = await buildItinerary(req.body)
    res.json({ data: itinerary })
  } catch (error) {
    next(error)
  }
}

export async function getAirports (req, res, next) {
  try {
    const q = String(req.query.q || '').trim()
    // 기본: 정적 데이터
    let list = airports

    // 키워드가 2자 이상이면 Amadeus 검색 시도 (공항+도시 동시 검색)
    if (q.length >= 2) {
      try {
        const items = await amadeusAdapters.searchAirports({ keyword: q, subType: 'AIRPORT,CITY', pageLimit: 25 })
        if (items?.length) {
          list = items
          // DB에 비동기 저장 (실패해도 무시)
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
        // Amadeus 실패 시 무시하고 정적 데이터 반환
        console.warn('getAirports: amadeus search failed', err?.message)
      }
    }

    res.json({ data: list })
  } catch (error) {
    next(error)
  }
}

export async function getAirportLocation (req, res, next) {
  try {
    const code = String(req.query.code || '').trim().toUpperCase()
    if (!code) return res.json({ data: null })
    const info = await amadeusAdapters.getAirportCoordinates(code)
    res.json({ data: info })
  } catch (error) {
    next(error)
  }
}
