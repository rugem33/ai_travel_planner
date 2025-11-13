import { fetchFlights, fetchHotels, searchAirports, unifiedHotelSearch, unifiedHotelSearchByCoords, getAirportCoordinates } from '../services/amadeus/index.js'
import { fetchAttractions, fetchRestaurants } from '../services/google/places.js'
import { buildItinerary } from '../services/openai/itinerary.js'
import airports from '../data/airports.js'
import { connectPostgres } from '../utils/postgres.js'

export async function getFlights (req, res, next) {
  try {
    const { origin, destination, departureDate, returnDate, adults = 1 } = req.query
    const flights = await fetchFlights({ origin, destination, departureDate, returnDate, adults })
    res.json({ data: flights })
  } catch (error) {
    next(error)
  }
}

export async function getHotels (req, res, next) {
  try {
    const { cityCode, checkInDate, checkOutDate, guests = 1, airportCode, mode = 'unified', lat, lng, radiusKm } = req.query
    const adults = Number(guests) || 1

    // 1) 통합 모드: 공항 코드 또는 좌표 기반으로 호텔 ID + 오퍼 조회
    if (mode === 'unified') {
      // 좌표 우선
      if (lat && lng && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
        const list = await unifiedHotelSearchByCoords({
          lat: Number(lat),
          lng: Number(lng),
          checkInDate,
          checkOutDate,
          adults,
          limit: 60,
          radiusKm: isNaN(Number(radiusKm)) ? undefined : Number(radiusKm)
        })
        return res.json({ data: list })
      }
      if (airportCode) {
        const list = await unifiedHotelSearch({
          airportCode,
          checkInDate,
          checkOutDate,
          adults,
          limit: 60
        })
        return res.json({ data: list })
      }
    }

    // 2) 기본 모드: cityCode 직접 사용 (Amadeus hotel-offers 단순 호출)
    if (!cityCode) {
      return res.json({ data: [] })
    }
    const hotels = await fetchHotels({ cityCode, checkInDate, checkOutDate, guests: adults })
    // 기존 raw 구조(data.data[])와 통합 구조 통일 필요 시 여기서 매핑 가능하나, 프론트에서 unified 모드만 사용 중.
    res.json({ data: hotels })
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
        const items = await searchAirports({ keyword: q, subType: 'AIRPORT,CITY', pageLimit: 25 })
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
    const info = await getAirportCoordinates(code)
    res.json({ data: info })
  } catch (error) {
    next(error)
  }
}
