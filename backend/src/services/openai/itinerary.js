import axios from 'axios'

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions'
const DEFAULT_OPENAI_MODEL = 'gpt-4.1'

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

function sanitizeItems (items) {
  return ensureArray(items).map(item => ({
    type: item?.type === 'transport' ? 'transport' : 'item',
    category: String(item?.category || item?.type || 'etc'),
    name: String(item?.name || '').slice(0, 120),
    time: String(item?.time || ''),
    description: String(item?.description || ''),
    date: typeof item?.date === 'string' ? item.date : undefined,
    mode: item?.mode ? String(item.mode) : undefined,
    minutes: typeof item?.minutes === 'number' ? item.minutes : undefined
  }))
}

function buildPrompt ({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems }) {
  const systemPrompt = `You are an expert travel planner. Create a structured itinerary.

Output rules:
- Only return valid JSON.
- Dates must run from ${startDate} to ${endDate}.
- Use local time 24h format with "HH:MM ~ HH:MM" ranges inside preferred window (${activityTimes.start} - ${activityTimes.end}).
- Insert transport entries with mode (도보, 자동차, 열차, 지하철) and minutes between each place.
- If currentItems are provided, keep their order per date and only recalculate times and transport.
- Never use placeholders such as 'etc', '...', or '기타' to shorten the plan; fully list every activity and transport entry for each day.
- Do not invent extra days. Avoid markdown.`

  const userContent = {
    tripWindow: { startDate, endDate },
    activityTimes,
    flights,
    hotels,
    attractions,
    restaurants,
    currentItems
  }

  return { systemPrompt, userContent: JSON.stringify(userContent, null, 2) }
}

function extractChoiceContent (choice = {}) {
  const message = choice?.message || {}

  if (typeof message.content === 'string' && message.content.trim()) {
    return { content: message.content.trim(), source: 'content' }
  }

  const toolArguments = message?.tool_calls?.find(call => call?.function?.arguments)?.function?.arguments
  if (typeof toolArguments === 'string' && toolArguments.trim()) {
    return { content: toolArguments.trim(), source: 'tool_call' }
  }

  if (typeof message.refusal === 'string' && message.refusal.trim()) {
    return { refusal: message.refusal.trim(), source: 'refusal' }
  }

  return { content: null, finishReason: choice?.finish_reason }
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
    ensureArray(col?.items).forEach(it => {
      if (it?.type === 'transport') {
        const minutes = Number(it?.minutes)
        if (!Number.isNaN(minutes)) {
          items.push({
            type: 'transport',
            mode: String(it?.mode || '도보'),
            minutes
          })
        }
        return
      }
      const name = String(it?.name || '').trim()
      if (!name) return
      items.push({
        type: 'item',
        category: String(it?.category || 'etc'),
        name,
        time: normalizeTimeRange(it?.time || ''),
        description: String(it?.description || '')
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

function buildRangeColumns (startDate, endDate) {
  const start = new Date(startDate)
  const end = new Date(endDate)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return []

  const columns = []
  for (let cursor = new Date(start); cursor <= end; cursor = new Date(cursor.setDate(cursor.getDate() + 1))) {
    columns.push({ date: formatDate(cursor), items: [] })
  }
  return columns
}

function buildFallbackColumns ({ startDate, endDate, currentItems }) {
  const grouped = new Map()

  ensureArray(currentItems).forEach(item => {
    const dateKey = formatDate(item?.date)
    if (!dateKey) return
    const { date, ...rest } = item
    if (!grouped.has(dateKey)) grouped.set(dateKey, [])
    grouped.get(dateKey).push(rest)
  })

  if (grouped.size) {
    return Array.from(grouped.entries()).map(([date, items]) => ({ date, items }))
  }

  return buildRangeColumns(startDate, endDate)
}

export async function buildItinerary (payload = {}) {
  if (!process.env.OPENAI_API_KEY) {
    throw new ItineraryError('OpenAI API Key가 설정되지 않았습니다.', { status: 500, code: 'MISSING_API_KEY' })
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
  const activityTimes = {
    start: payload?.activityTimes?.start || '09:00',
    end: payload?.activityTimes?.end || '18:00'
  }
  const currentItems = sanitizeItems(payload?.currentItems)

  const isRegeneration = Boolean(payload?.isRegeneration) || currentItems.length > 0
  const resolvedModel = process.env.OPENAI_MODEL || (isRegeneration ? 'o3' : DEFAULT_OPENAI_MODEL)

  const { systemPrompt, userContent } = buildPrompt({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems })

  try {
    console.log('[buildItinerary] Calling OpenAI API...')
    const response = await axios.post(
      OPENAI_API_URL,
      {
        model: resolvedModel,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        response_format: { type: 'json_object' },
        max_completion_tokens: 4000
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    )

    const choice = response?.data?.choices?.[0]
    const { content, refusal, finishReason } = extractChoiceContent(choice)

    if (refusal) {
      throw new ItineraryError('모델이 요청을 거부했습니다.', {
        status: 502,
        code: 'MODEL_REFUSAL',
        details: { refusal, finishReason: finishReason || choice?.finish_reason }
      })
    }

    if (!content) {
      throw new ItineraryError('일정 응답이 비어 있습니다.', {
        status: 502,
        code: 'EMPTY_RESPONSE',
        details: { finishReason: finishReason || choice?.finish_reason, choice: choice || null }
      })
    }

    let parsed
    try {
      parsed = JSON.parse(content)
    } catch (err) {
      throw new ItineraryError('일정 JSON 해석에 실패했습니다.', { status: 502, code: 'PARSE_ERROR', details: content })
    }

    let columns = normalizeColumns(parsed.columns || parsed.itinerary || parsed.plan)
    const warnings = []
    if (!columns.length) {
      warnings.push({ code: 'NO_ITINERARY', message: '모델이 일정을 반환하지 않아 fallback이 적용되었습니다.' })
      columns = buildFallbackColumns({ startDate, endDate, currentItems })
    }

    return {
      columns,
      meta: {
        model: response?.data?.model,
        createdAt: new Date().toISOString(),
        usage: response?.data?.usage || null,
        source: 'openai',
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
