import axios from 'axios'

const GOOGLE_AI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
const DEFAULT_GOOGLE_MODEL = 'gemini-2.5-flash'

class ItineraryError extends Error {
  constructor (message, { status = 500, code = 'ITINERARY_ERROR', details = null } = {}) {
    super(message)
    this.name = 'ItineraryError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function isDateLike (value) {
  if (typeof value !== 'string' || !value.trim()) return false
  const parsed = Date.parse(value)
  return !Number.isNaN(parsed)
}

function ensureArray (value) {
  return Array.isArray(value) ? value : []
}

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
      // image removed to save tokens
    }))
  }))
}

function buildPrompt ({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar }) {
  const timeWindowText = activityTimes?.byDate && Object.keys(activityTimes.byDate).length
    ? 'Use per-day time windows from activityTimes.byDate; if a date is missing, fall back to activityTimes.defaultStart and activityTimes.defaultEnd.'
    : `Use local time 24h format with "HH:MM ~ HH:MM" ranges inside preferred window (${activityTimes.start} - ${activityTimes.end}).`

  const transportModes = useCar ? '도보, 자동차, 열차, 지하철' : '도보, 열차, 지하철 (Do NOT use 자동차/Car/Taxi)'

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

function normalizeTimeRange (value) {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, ' ').trim()
  if (compact.includes('~')) return compact
  return compact
}

function normalizeColumns (rawColumns) {
  const columns = []
  ensureArray(rawColumns).forEach(col => {
    const date = String(col?.date || '').trim()
    if (!date) return
    const items = []
    // Support both 'items' and 'activities' (Gemini often returns 'activities')
    const rawItems = ensureArray(col?.items || col?.activities)

    rawItems.forEach(it => {
      // Handle Transport
      // Check for nested transport object or direct properties
      // Gemini sometimes embeds transport info in an activity item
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
          // If it is primarily a transport item, stop here.
          // However, if it has significant activity data (unlikely based on logs), we might miss it.
          // Based on logs, transport items are distinct "move" steps.
          return
        }
      }

      // Handle Regular Item
      // Gemini 2.5 often puts name in place.name or just uses description
      const name = String(it?.name || it?.place?.name || it?.activity || it?.description || '').trim()
      if (!name) return

      // Normalize time: prefer 'time', fallback to 'start' or 'start ~ end'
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

function formatDate (value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date?.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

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

export async function buildItinerary (payload = {}) {
  if (!process.env.GOOGLE_AI_API_KEY) {
    throw new ItineraryError('Google AI API Key가 설정되지 않았습니다.', { status: 500, code: 'MISSING_API_KEY' })
  }

  const startDate = payload?.startDate
  const endDate = payload?.endDate
  if (!isDateLike(startDate) || !isDateLike(endDate)) {
    throw new ItineraryError('여행 시작일과 종료일이 필요합니다.', { status: 400, code: 'INVALID_DATE' })
  }

  const flights = ensureArray(payload?.flights)
  const hotels = ensureArray(payload?.hotels)
  const attractions = ensureArray(payload?.attractions)
  const restaurants = ensureArray(payload?.restaurants)
  const activityTimes = normalizeActivityTimes(payload?.activityTimes, { startDate, endDate })
  const currentItems = sanitizeCurrentItinerary(payload?.currentItems)
  const useCar = payload?.useCar === true

  const envModel = typeof process.env.GOOGLE_AI_MODEL === 'string' ? process.env.GOOGLE_AI_MODEL.trim() : ''
  const resolvedModel = envModel || DEFAULT_GOOGLE_MODEL

  // 1. Build Image Map (ID/Name -> Image URL)
  const imageMap = new Map()
  const addToMap = (items) => {
    ensureArray(items).forEach(item => {
      const img = item.image || item.imageUrl
      if (img) {
        if (item.id) imageMap.set(String(item.id), img)
        if (item.hotelId) imageMap.set(String(item.hotelId), img)

        const name = (item.name || '').trim()
        if (name) {
          imageMap.set(name, img)
          imageMap.set(name.toLowerCase().replace(/\s+/g, ''), img)
        }

        if (item.place) {
          const place = (item.place || '').trim()
          imageMap.set(place, img)
          imageMap.set(place.toLowerCase().replace(/\s+/g, ''), img)
        }
      }
    })
  }
  addToMap(hotels)
  addToMap(attractions)
  addToMap(restaurants)
  ensureArray(payload?.currentItems).forEach(col => addToMap(col.items))

  const { systemPrompt, userContent } = buildPrompt({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar })

  try {
    console.log('[buildItinerary] Calling Google AI API...')
    const url = `${GOOGLE_AI_API_URL}/${resolvedModel}:generateContent?key=${process.env.GOOGLE_AI_API_KEY}`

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
        }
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

    let columns = normalizeColumns(Array.isArray(parsed) ? parsed : (parsed.columns || parsed.itinerary || parsed.plan || parsed.tripPlan || parsed.schedule))
    const warnings = []
    if (!columns.length) {
      warnings.push({ code: 'NO_ITINERARY', message: '모델이 일정을 반환하지 않아 fallback이 적용되었습니다.' })
      columns = buildFallbackColumns({ startDate, endDate, currentItems })
    }

    // 2. Restore Images & Merge Consecutive Transports
    columns.forEach(col => {
      if (Array.isArray(col.items)) {
        // 2-1. Restore Images
        col.items.forEach(item => {
          if (!item.image) {
            // Try ID match
            if (item.id && imageMap.has(String(item.id))) {
              item.image = imageMap.get(String(item.id))
              return
            }

            // Try Name match
            const name = (item.name || '').trim()
            if (name) {
              if (imageMap.has(name)) {
                item.image = imageMap.get(name)
                return
              }
              const normalized = name.toLowerCase().replace(/\s+/g, '')
              if (imageMap.has(normalized)) {
                item.image = imageMap.get(normalized)
                return
              }
            }

            // Try Place match
            const place = (item.place || '').trim()
            if (place) {
              if (imageMap.has(place)) {
                item.image = imageMap.get(place)
                return
              }
              const normalized = place.toLowerCase().replace(/\s+/g, '')
              if (imageMap.has(normalized)) {
                item.image = imageMap.get(normalized)
              }
            }
          }
        })

        // 2-2. Merge Consecutive Transports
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
    })

    return {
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
  } catch (error) {
    console.error('[buildItinerary] Error details:', error.response?.data || error.message)
    if (error instanceof ItineraryError) throw error

    const upstream = error?.response?.data
    const message = upstream?.error?.message || error.message || '일정 생성 중 오류가 발생했습니다.'
    throw new ItineraryError(message, { status: upstream?.error?.code ? 502 : 500, code: 'UPSTREAM_ERROR', details: upstream })
  }
}

export { ItineraryError }
