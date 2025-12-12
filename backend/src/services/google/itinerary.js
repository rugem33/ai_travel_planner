import axios from 'axios'
import crypto from 'crypto'
import { fetchImageForQuery } from './places.js'
import { getRedisClient } from '../../utils/redis.js'
import { connectPostgres } from '../../utils/postgres.js'

// Google Gemini API 엔드포인트 및 기본 모델 설정
const GOOGLE_AI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
const DEFAULT_GOOGLE_MODEL = 'gemini-2.5-flash'

// 일정 생성 관련 커스텀 에러 클래스
class ItineraryError extends Error {
  constructor (message, { status = 500, code = 'ITINERARY_ERROR', details = null } = {}) {
    super(message)
    this.name = 'ItineraryError'
    this.status = status
    this.code = code
    this.details = details
  }
}

// 날짜 형식 유효성 검사 함수
function isDateLike (value) {
  if (typeof value !== 'string' || !value.trim()) return false
  const parsed = Date.parse(value)
  return !Number.isNaN(parsed)
}

// 배열 보장 함수 (배열이 아니면 빈 배열 반환)
function ensureArray (value) {
  return Array.isArray(value) ? value : []
}

// 기존 일정 데이터 정제 함수 (AI 프롬프트용)
function sanitizeCurrentItinerary (columns) {
  return ensureArray(columns).map(col => ({
    date: String(col?.date || ''),
    items: ensureArray(col?.items).map(item => ({
      type: item?.type === 'transport' ? 'transport' : 'item',
      category: String(item?.category || item?.type || 'etc'),
      name: String(item?.name || '').slice(0, 120),
      time: String(item?.time || ''),
      description: String(item?.description || ''),
      area: String(item?.area || ''),
      id: typeof item?.id === 'string' ? item.id : undefined,
      locked: item?.locked === true,
      mode: item?.mode ? String(item.mode) : undefined,
      minutes: typeof item?.minutes === 'number' ? item.minutes : undefined
      // 토큰 절약을 위해 이미지는 제거함
    }))
  }))
}

// AI 프롬프트 구성 함수
function buildPrompt ({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar }) {
  // 활동 시간 윈도우 텍스트 생성
  const timeWindowText = activityTimes?.byDate && Object.keys(activityTimes.byDate).length
    ? 'Use per-day time windows from activityTimes.byDate; if a date is missing, fall back to activityTimes.defaultStart and activityTimes.defaultEnd.'
    : `Use local time 24h format with "HH:MM ~ HH:MM" ranges inside preferred window (${activityTimes.start} - ${activityTimes.end}).`

  // 이동 수단 옵션 설정
  const transportModes = useCar ? '도보, 자동차, 열차, 지하철' : '도보, 열차, 지하철 (Do NOT use 자동차/Car/Taxi)'

  // 시스템 프롬프트 작성
  const systemPrompt = `You are an expert travel planner. Create a structured itinerary.

Output rules:
- Only return valid JSON.
- Dates must run from ${startDate} to ${endDate}.
- ${timeWindowText}
- **Strictly follow activity-times** for start and end times of each day.
- **Daily Start/End Rules**:
  - **First Day (${startDate})**: MUST start at the **Airport** and end at the **Hotel**.
  - **Last Day (${endDate})**: MUST start at the **Hotel** and end at the **Airport**.
  - **All Middle Days**: MUST start at the **Hotel** and end at the **Hotel**.
- Insert movement entries between places as items with \`category: "arrival"\` or \`"departure"\`.
- Include \`mode\` (${transportModes}), \`minutes\`, and a **detailed description** of the route in these items.
- Do NOT use \`type: "transport"\` anymore.
- **LOCKED ITEMS RULE**: If \`currentItems\` are provided, you MUST respect the order of items marked with \`"locked": true\`.
  - **DO NOT REORDER** locked items.
  - **DO NOT REMOVE** locked items.
  - **DO NOT ADD** new activities between locked items unless absolutely necessary (e.g. meals if missing).
  - **MUST RECALCULATE** start times and transport (mode, minutes) between these items based on the new sequence.
  - **IMPORTANT**: Any existing \`arrival\` or \`departure\` items in \`currentItems\` are outdated. **IGNORE** them and **GENERATE NEW** movement entries between the locked activities.
  - Preserve the \`id\` and \`name\` of locked items exactly.
- Never use placeholders such as 'etc', '...', or '기타' to shorten the plan; fully list every activity and transport entry for each day.
- Do not invent extra days. Avoid markdown.
- **Meal Category Update Rule**: If a meal item (breakfast, lunch, dinner) is moved to a different time of day in \`currentItems\`, you MUST update its category to match the new time (e.g., if a 'Dinner' item is now in the morning slot, change its category to 'Breakfast' or '아침').
- **Cafe Scheduling Rule**: Do not schedule items with category 'Cafe' or '카페' immediately BEFORE any meal item ('아침', '점심', '저녁', '식사'). Cafes should generally be placed AFTER meals.

**Category Mapping Rules**:
Use the following mapping for the 'category' field. The value must be one of the Korean terms below:
- arrival -> '공항/이동'
- departure -> '공항/이동'
- hotel_activity -> '숙소'
- hotel_checkin -> '체크인'
- hotel_checkout -> '체크아웃'
- hotel_rest -> '휴식'
- meal -> '식사'
- lunch -> '점심'
- dinner -> '저녁'
- breakfast -> '아침'
- cafe -> '카페'
- place_of_worship -> '관광지'
- park -> '공원'
- amusement_park -> '테마파크'
- point_of_interest -> '관광지'
- landmark -> '명소'
- museum -> '박물관'
- shopping -> '쇼핑'
- leisure -> '여가'
- city_hall -> '관공서'
- art_gallery -> '미술관'
- aquarium -> '아쿠아리움'
- zoo -> '동물원'
- etc -> '기타'

**Mandatory Inclusion**:
- You MUST include ALL selected items provided in the input (hotels, restaurants, attractions).
- Distribute them logically across the days.
- Do not omit any selected item.
- **CRITICAL**: When scheduling a selected item (hotel, restaurant, attraction), you MUST copy its \`id\` (or \`hotelId\`) from the input to the \`id\` field of the output item. This is required to link images.
- Use the exact \`name\` from the input.`

  // 사용자 데이터 구성
  const userContent = {
    tripWindow: { startDate, endDate },
    activityTimes,
    flights,
    hotels,
    attractions,
    restaurants,
    currentItems,
    useCar,
    travelRules: {
      firstDayStart: 'airport',
      middleDaysStart: 'hotel',
      middleDaysEnd: 'hotel',
      lastDayEnd: 'airport'
    }
  }

  return { systemPrompt, userContent: JSON.stringify(userContent, null, 2) }
}

// 시간 범위 문자열 정규화 함수
function normalizeTimeRange (value) {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, ' ').trim()
  if (compact.includes('~')) return compact
  return compact
}

// AI 응답 데이터(JSON)를 앱 내부 구조로 정규화하는 함수
function normalizeColumns (rawColumns) {
  const columns = []
  ensureArray(rawColumns).forEach(col => {
    const date = String(col?.date || '').trim()
    if (!date) return
    const items = []
    // 'items'와 'activities' 필드 모두 지원 (Gemini가 가끔 'activities'로 반환하는 경우 대응)
    const rawItems = ensureArray(col?.items || col?.activities)

    rawItems.forEach(it => {
      // 이동(Transport) 항목 처리
      // 중첩된 transport 객체 또는 직접 속성 확인
      if (it?.type === 'transport' || it?.transport) {
        const mode = it?.transport?.mode || it?.mode || '도보'
        const minutes = Number(it?.transport?.minutes || it?.minutes)
        const description = it?.transport?.description || it?.description || ''

        if (!Number.isNaN(minutes)) {
          items.push({
            type: 'transport',
            mode: String(mode),
            minutes,
            description: String(description)
          })
          // 이동 항목은 여기서 처리 완료
          return
        }
      }

      // 일반 활동 항목 처리
      const name = String(it?.name || it?.place?.name || it?.activity || it?.description || '').trim()
      if (!name) return

      // 시간 정규화: 'time' 필드 우선, 없으면 'start' 또는 'start ~ end' 조합 사용
      let timeStr = normalizeTimeRange(it?.time || '')
      if (!timeStr && it?.start) {
        timeStr = it.start
        if (it.end && it.end !== it.start) {
          timeStr += ` ~ ${it.end}`
        }
      }

      items.push({
        type: 'item',
        category: String(it?.category || it?.type || 'etc'),
        name,
        time: timeStr,
        description: String(it?.description || ''),
        area: String(it?.area || it?.place?.area || ''),
        id: typeof it?.id === 'string' ? it.id : undefined,
        locked: it?.locked === true,
        image: it?.image || it?.imageUrl || undefined,
        mode: it?.mode || it?.transport?.mode || undefined,
        minutes: Number(it?.minutes || it?.transport?.minutes) || undefined
      })
    })

    columns.push({ date, items })
  })
  return columns
}

// 날짜 포맷팅 함수 (YYYY-MM-DD)
function formatDate (value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date?.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

// AI 응답 실패 시 폴백(기본) 일정 데이터 생성 함수
function buildFallbackColumns ({ startDate, endDate, currentItems }) {
  const columnsMap = new Map()
  ensureArray(currentItems).forEach(col => {
    const dateKey = formatDate(col?.date)
    if (dateKey) columnsMap.set(dateKey, ensureArray(col?.items))
  })

  const start = new Date(startDate)
  const end = new Date(endDate)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return []

  const columns = []
  for (let cursor = new Date(start); cursor <= end; cursor = new Date(cursor.setDate(cursor.getDate() + 1))) {
    const date = formatDate(cursor)
    columns.push({ date, items: columnsMap.get(date) || [] })
  }
  return columns
}

// 활동 시간 설정 정규화 함수
function normalizeActivityTimes (input, { startDate, endDate }) {
  const firstEntry = Array.isArray(input) && input.length ? input[0] : null
  const defaultStart = input?.start || firstEntry?.start || '09:00'
  const defaultEnd = input?.end || firstEntry?.end || '18:00'

  if (Array.isArray(input)) {
    const byDate = {}
    input.forEach(entry => {
      const date = typeof entry?.date === 'string' ? entry.date : ''
      if (!date) return
      byDate[date] = {
        start: typeof entry?.start === 'string' && entry.start ? entry.start : defaultStart,
        end: typeof entry?.end === 'string' && entry.end ? entry.end : defaultEnd
      }
    })

    return {
      start: defaultStart,
      end: defaultEnd,
      byDate,
      defaultStart,
      defaultEnd,
      window: { startDate, endDate }
    }
  }

  return {
    start: defaultStart,
    end: defaultEnd,
    defaultStart,
    defaultEnd,
    byDate: {},
    window: { startDate, endDate }
  }
}

// 일정 생성 메인 함수
export async function buildItinerary (payload = {}) {
  // API 키 확인
  if (!process.env.GOOGLE_AI_API_KEY) {
    throw new ItineraryError('Google AI API Key가 설정되지 않았습니다.', { status: 500, code: 'MISSING_API_KEY' })
  }

  // 캐시 키 생성 (payload 기반 해시)
  const cacheKey = `itinerary:${crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`
  let redis = null
  try {
    redis = getRedisClient()
    const cached = await redis.get(cacheKey)
    if (cached) {
      console.log('[buildItinerary] Cache hit! Returning cached itinerary.')
      return JSON.parse(cached)
    }
  } catch (err) {
    console.warn('[buildItinerary] Redis cache check failed:', err.message)
  }

  const startDate = payload?.startDate
  const endDate = payload?.endDate
  if (!isDateLike(startDate) || !isDateLike(endDate)) {
    throw new ItineraryError('여행 시작일과 종료일이 필요합니다.', { status: 400, code: 'INVALID_DATE' })
  }

  // 입력 데이터 정리
  const flights = ensureArray(payload?.flights)
  const hotels = ensureArray(payload?.hotels)
  const attractions = ensureArray(payload?.attractions)
  const restaurants = ensureArray(payload?.restaurants)
  const activityTimes = normalizeActivityTimes(payload?.activityTimes, { startDate, endDate })
  const currentItems = sanitizeCurrentItinerary(payload?.currentItems)
  const useCar = payload?.useCar === true

  const envModel = typeof process.env.GOOGLE_AI_MODEL === 'string' ? process.env.GOOGLE_AI_MODEL.trim() : ''
  const resolvedModel = envModel || DEFAULT_GOOGLE_MODEL

  // 1. 아이템 데이터 맵 생성 (ID/이름 -> { image, lat, lng, area })
  // AI는 텍스트만 반환하므로, 나중에 이미지와 좌표를 다시 연결하기 위해 매핑을 미리 생성
  const itemDataMap = new Map()
  const addToMap = (items) => {
    ensureArray(items).forEach(item => {
      const data = {
        image: item.image || item.imageUrl,
        lat: item.lat || item.latitude,
        lng: item.lng || item.longitude,
        area: item.area || item.city
      }

      // 유효한 데이터가 하나라도 있으면 저장
      if (data.image || (data.lat && data.lng)) {
        if (item.id) itemDataMap.set(String(item.id), data)
        if (item.hotelId) itemDataMap.set(String(item.hotelId), data)

        const name = (item.name || '').trim()
        if (name) {
          if (!itemDataMap.has(name)) itemDataMap.set(name, data)
          const normalized = name.toLowerCase().replace(/\s+/g, '')
          if (!itemDataMap.has(normalized)) itemDataMap.set(normalized, data)
        }

        if (item.place) {
          const place = (item.place || '').trim()
          if (!itemDataMap.has(place)) itemDataMap.set(place, data)
          const normalized = place.toLowerCase().replace(/\s+/g, '')
          if (!itemDataMap.has(normalized)) itemDataMap.set(normalized, data)
        }
      }
    })
  }
  addToMap(hotels)
  addToMap(attractions)
  addToMap(restaurants)
  ensureArray(payload?.currentItems).forEach(col => addToMap(col.items))

  // 프롬프트 생성
  const { systemPrompt, userContent } = buildPrompt({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar })

  try {
    console.log('[buildItinerary] Calling Google AI API...')
    const url = `${GOOGLE_AI_API_URL}/${resolvedModel}:generateContent?key=${process.env.GOOGLE_AI_API_KEY}`

    // Google AI API 호출
    const response = await axios.post(
      url,
      {
        contents: [{
          parts: [{ text: userContent }]
        }],
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        generationConfig: {
          responseMimeType: 'application/json'
        }
      },
      {
        headers: {
          'Content-Type': 'application/json'
        },
        family: 4
      }
    )

    console.log('[buildItinerary] Google AI Response:', JSON.stringify(response.data, null, 2))

    const candidate = response?.data?.candidates?.[0]
    const contentPart = candidate?.content?.parts?.[0]
    const content = contentPart?.text

    if (!content) {
      throw new ItineraryError('일정 응답이 비어 있습니다.', {
        status: 502,
        code: 'EMPTY_RESPONSE',
        details: { finishReason: candidate?.finishReason, candidate: candidate || null }
      })
    }

    let parsed
    try {
      parsed = JSON.parse(content)
    } catch (err) {
      throw new ItineraryError('일정 JSON 해석에 실패했습니다.', { status: 502, code: 'PARSE_ERROR', details: content })
    }

    // 응답 데이터 정규화
    let columns = normalizeColumns(Array.isArray(parsed) ? parsed : (parsed.columns || parsed.itinerary || parsed.plan || parsed.tripPlan || parsed.schedule))
    const warnings = []
    if (!columns.length) {
      warnings.push({ code: 'NO_ITINERARY', message: '모델이 일정을 반환하지 않아 fallback이 적용되었습니다.' })
      columns = buildFallbackColumns({ startDate, endDate, currentItems })
    }

    // 2. 이미지 및 좌표 복원, 연속된 이동 항목 병합
    await Promise.all(columns.map(async (col) => {
      if (Array.isArray(col.items)) {
        // 2-1. 데이터 복원
        await Promise.all(col.items.map(async (item) => {
          let data = null

          // ID 매칭 시도
          if (item.id && itemDataMap.has(String(item.id))) {
            data = itemDataMap.get(String(item.id))
          } else {
            // 이름 매칭 시도
            const name = (item.name || '').trim()
            if (name) {
              if (itemDataMap.has(name)) {
                data = itemDataMap.get(name)
              } else {
                const normalized = name.toLowerCase().replace(/\s+/g, '')
                if (itemDataMap.has(normalized)) {
                  data = itemDataMap.get(normalized)
                }
              }
            }
            // 장소명 매칭 시도
            if (!data) {
              const place = (item.place || '').trim()
              if (place) {
                if (itemDataMap.has(place)) {
                  data = itemDataMap.get(place)
                } else {
                  const normalized = place.toLowerCase().replace(/\s+/g, '')
                  if (itemDataMap.has(normalized)) {
                    data = itemDataMap.get(normalized)
                  }
                }
              }
            }
          }

          if (data) {
            if (!item.image && data.image) item.image = data.image
            if (!item.lat && data.lat) item.lat = data.lat
            if (!item.lng && data.lng) item.lng = data.lng
            if (!item.area && data.area) item.area = data.area
          }

          // 이미지 폴백 (여전히 이미지가 없으면 검색)
          if (!item.image && item.type !== 'transport' && item.name) {
            const fetchedImage = await fetchImageForQuery(item.name)
            if (fetchedImage) {
              item.image = fetchedImage
            }
          }
        }))

        // 2-2. 연속된 이동 항목 병합
        const mergedItems = []
        let pendingTransport = null

        col.items.forEach(item => {
          if (item.type === 'transport') {
            if (pendingTransport) {
              if (pendingTransport.mode === item.mode) {
                const parseMin = (m) => {
                  if (typeof m === 'number') return m
                  if (typeof m === 'string') return parseInt(m.replace(/[^0-9]/g, '')) || 0
                  return 0
                }
                const currentMinutes = parseMin(item.minutes)
                const pendingMinutes = parseMin(pendingTransport.minutes)
                pendingTransport.minutes = pendingMinutes + currentMinutes
              } else {
                mergedItems.push(pendingTransport)
                pendingTransport = item
              }
            } else {
              pendingTransport = item
            }
          } else {
            if (pendingTransport) {
              mergedItems.push(pendingTransport)
              pendingTransport = null
            }
            mergedItems.push(item)
          }
        })
        if (pendingTransport) {
          mergedItems.push(pendingTransport)
        }
        col.items = mergedItems
      }
    }))

    const result = {
      columns,
      meta: {
        model: resolvedModel,
        createdAt: new Date().toISOString(),
        usage: response?.data?.usageMetadata || null,
        source: 'google-ai',
        warnings: warnings.length ? warnings : undefined,
        fallback: warnings.length ? { applied: true, strategy: columns.some(col => col.items?.length) ? 'currentItems' : 'dateRange' } : undefined
      }
    }

    // 캐시 저장 (1시간)
    if (!warnings.length) {
      // 1. Redis 저장
      if (redis) {
        try {
          await redis.setex(cacheKey, 3600, JSON.stringify(result))
          console.log('[buildItinerary] Result cached to Redis.')
        } catch (err) {
          console.warn('[buildItinerary] Failed to cache result to Redis:', err.message)
        }
      }

      // 2. DB 저장 (PostgreSQL)
      try {
        const pg = await connectPostgres()
        await pg.query(`
          CREATE TABLE IF NOT EXISTS itinerary_cache (
            hash TEXT PRIMARY KEY,
            result JSONB,
            created_at TIMESTAMPTZ DEFAULT NOW()
          )
        `)
        await pg.query(
          `INSERT INTO itinerary_cache (hash, result) VALUES ($1, $2)
           ON CONFLICT (hash) DO UPDATE SET result = EXCLUDED.result, created_at = NOW()`,
          [cacheKey, result]
        )
        console.log('[buildItinerary] Result cached to DB.')
      } catch (err) {
        console.warn('[buildItinerary] Failed to cache result to DB:', err.message)
      }
    }

    return result
  } catch (error) {
    console.error('[buildItinerary] Error details:', error.response?.data || error.message)
    if (error instanceof ItineraryError) throw error

    const upstream = error?.response?.data
    const message = upstream?.error?.message || error.message || '일정 생성 중 오류가 발생했습니다.'
    throw new ItineraryError(message, { status: upstream?.error?.code ? 502 : 500, code: 'UPSTREAM_ERROR', details: upstream })
  }
}

export { ItineraryError }
