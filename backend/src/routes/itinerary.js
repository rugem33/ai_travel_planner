import { Router } from 'express'
import { connectPostgres } from '../utils/postgres.js'
import { verifyToken } from '../utils/token.js'

const router = Router()
const TOKEN_COOKIE = 'traivel_auth_token'

// Save Itinerary
router.post('/', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '로그인이 필요합니다.' })
  }

  let user
  try {
    user = verifyToken(token)
  } catch (e) {
    return res.status(401).json({ message: '유효하지 않은 토큰입니다.' })
  }

  const { title, content, type } = req.body
  if (!title || !content) {
    return res.status(400).json({ message: '제목과 내용이 필요합니다.' })
  }

  const itineraryType = type || 'saved' // default to saved

  try {
    const client = await connectPostgres()
    const result = await client.query(
      'INSERT INTO itineraries (user_id, title, content, type) VALUES ($1, $2, $3, $4) RETURNING id',
      [user.id, title, content, itineraryType]
    )
    res.json({ message: '일정이 저장되었습니다.', id: result.rows[0].id })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: '일정 저장 중 오류가 발생했습니다.' })
  }
})

// Get Itinerary List
router.get('/list', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '로그인이 필요합니다.' })
  }

  let user
  try {
    user = verifyToken(token)
  } catch (e) {
    return res.status(401).json({ message: '유효하지 않은 토큰입니다.' })
  }

  try {
    const client = await connectPostgres()
    // memo 컬럼이 없을 수도 있으므로 확인 필요하지만, 일단 있다고 가정하거나 쿼리 수정
    // created_at은 기본적으로 있을 것으로 가정
    // type='saved' 인 것만 조회
    const result = await client.query(
      "SELECT id, title, created_at, memo, content FROM itineraries WHERE user_id = $1 AND type = 'saved' ORDER BY created_at DESC",
      [user.id]
    )
    res.json(result.rows)
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: '일정 목록 조회 중 오류가 발생했습니다.' })
  }
})

// Update Memo
router.put('/:id/memo', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) return res.status(401).json({ message: '로그인이 필요합니다.' })

  let user
  try {
    user = verifyToken(token)
  } catch (e) {
    return res.status(401).json({ message: '유효하지 않은 토큰입니다.' })
  }

  const { id } = req.params
  const { memo } = req.body

  try {
    const client = await connectPostgres()
    const result = await client.query(
      'UPDATE itineraries SET memo = $1 WHERE id = $2 AND user_id = $3',
      [memo, id, user.id]
    )
    if (result.rowCount === 0) {
      return res.status(404).json({ message: '일정을 찾을 수 없거나 권한이 없습니다.' })
    }
    res.json({ message: '메모가 저장되었습니다.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: '메모 저장 중 오류가 발생했습니다.' })
  }
})

// Delete Itinerary
router.delete('/:id', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) return res.status(401).json({ message: '로그인이 필요합니다.' })

  let user
  try {
    user = verifyToken(token)
  } catch (e) {
    return res.status(401).json({ message: '유효하지 않은 토큰입니다.' })
  }

  const { id } = req.params

  try {
    const client = await connectPostgres()
    const result = await client.query(
      'DELETE FROM itineraries WHERE id = $1 AND user_id = $2',
      [id, user.id]
    )
    if (result.rowCount === 0) {
      return res.status(404).json({ message: '일정을 찾을 수 없거나 권한이 없습니다.' })
    }
    res.json({ message: '일정이 삭제되었습니다.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: '일정 삭제 중 오류가 발생했습니다.' })
  }
})

// Get Itinerary (Public)
router.get('/:id', async (req, res) => {
  const { id } = req.params
  try {
    const client = await connectPostgres()
    const result = await client.query(
      'SELECT * FROM itineraries WHERE id = $1',
      [id]
    )
    if (result.rows.length === 0) {
      return res.status(404).json({ message: '일정을 찾을 수 없습니다.' })
    }
    res.json(result.rows[0])
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: '일정 조회 중 오류가 발생했습니다.' })
  }
})

export default router
