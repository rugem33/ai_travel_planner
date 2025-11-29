import * as amadeusService from '../services/amadeus/index.js'
import { fetchAttractions, fetchRestaurants } from '../services/google/places.js'
import { buildItinerary } from '../services/openai/itinerary.js'
import airports from '../data/airports.js'
import { connectPostgres } from '../utils/postgres.js'

// 테스트에서 주입할 수 있도록 어댑터 레이어를 분리
export const amadeusAdapters = { ...amadeusService }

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
    const { cityCode, checkInDate, checkOutDate, guests = 1, airportCode, mode = 'unified', lat, lng, radiusKm, sort, keyword } = req.query
    const adults = Number(guests) || 1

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

    // 1) 통합 모드: 공항 코드 또는 좌표 기반으로 호텔 ID + 오퍼 조회
    if (mode === 'unified') {
      let coordResult = null
      // 좌표 우선
      if (lat && lng && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
        coordResult = unwrapHotelResult(await amadeusAdapters.unifiedHotelSearchByCoords({
          lat: Number(lat),
          lng: Number(lng),
          checkInDate,
          checkOutDate,
          adults,
          limit: 60,
          radiusKm: isNaN(Number(radiusKm)) ? undefined : Number(radiusKm),
          sort,
          keyword
        }))
        if (coordResult.error) {
          return respondWithError({ ...coordResult.error, sampleData: coordResult.sampleData })
        }
        if (coordResult.data.length) {
          return res.json({ data: coordResult.data })
        }
      }
      if (airportCode) {
        const list = unwrapHotelResult(await amadeusAdapters.unifiedHotelSearch({
          airportCode,
          checkInDate,
          checkOutDate,
          adults,
          limit: 60,
          sort,
          keyword,
          radiusKm: isNaN(Number(radiusKm)) ? undefined : Number(radiusKm)
        }))
        if (list.error) {
          return respondWithError({ ...list.error, sampleData: list.sampleData })
        }
        if (!list.data.length && list.sampleData?.length) {
          return respondWithError({
            message: '실시간 호텔 정보를 불러오지 못했습니다.',
            reason: 'NO_RESULTS',
            status: 503,
            sampleData: list.sampleData
          })
        }
        // 좌표 기반 조회가 실패했을 때는 빈 배열 대신 공항 기반 결과를 반환한다.
        if (list.data.length) return res.json({ data: list.data })
      }
      if (coordResult) {
        // 좌표 값은 있었으나 공항 코드가 없어 fallback 할 수 없는 경우
        if (coordResult.data.length) return res.json({ data: coordResult.data })
        if (coordResult.sampleData?.length || coordResult.error) {
          return respondWithError({ ...coordResult.error, sampleData: coordResult.sampleData })
        }
      }
    }

    // 2) 기본 모드: cityCode 직접 사용 (Amadeus hotel-offers 단순 호출)
    if (!cityCode) {
      return res.status(400).json({
        data: [],
        error: {
          message: 'cityCode가 필요합니다.',
          reason: 'CITY_CODE_REQUIRED',
          status: 400
        }
      })
    }
    const hotels = await amadeusAdapters.fetchHotels({ cityCode, checkInDate, checkOutDate, guests: adults })
    const mapped = unwrapHotelResult(hotels)
    if (mapped.error) {
      return respondWithError({ ...mapped.error, sampleData: mapped.sampleData })
    }
    if (!mapped.data.length) {
      return respondWithError({
        message: '호텔 검색 결과가 없습니다.',
        reason: 'NO_RESULTS',
        status: 503,
        sampleData: mapped.sampleData
      })
    }
    // 기존 raw 구조(data.data[])와 통합 구조 통일 필요 시 여기서 매핑 가능하나, 프론트에서 unified 모드만 사용 중.
    res.json({ data: mapped.data })
  } catch (error) {
    next(error)
  }
}

// 간단 이름 전용 조회: 초기에 키워드 없이 좌표/공항 기반으로 호텔 이름 목록만 반환
export async function getHotelNames (req, res, next) {
  try {
    const { airportCode, lat, lng, checkInDate, checkOutDate, guests = 1, radiusKm } = req.query
    const adults = Number(guests) || 1
    let list = []
    if (lat && lng && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
      const response = unwrapHotelResult(await amadeusAdapters.unifiedHotelSearchByCoords({
        lat: Number(lat),
        lng: Number(lng),
        checkInDate,
        checkOutDate,
        adults,
        limit: 60,
        radiusKm: isNaN(Number(radiusKm)) ? undefined : Number(radiusKm)
      }))
      list = response.error ? response.sampleData || [] : response.data
    } else if (airportCode) {
      const response = unwrapHotelResult(await amadeusAdapters.unifiedHotelSearch({
        airportCode,
        checkInDate,
        checkOutDate,
        adults,
        limit: 60
      }))
      list = response.error ? response.sampleData || [] : response.data
    }
    const names = Array.isArray(list) ? list.map(i => i?.name).filter(Boolean) : []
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
