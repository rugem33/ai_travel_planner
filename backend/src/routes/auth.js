import { Router } from 'express'
import bcrypt from '../utils/bcrypt.js'
import { connectPostgres } from '../utils/postgres.js'
import { signToken, verifyToken } from '../utils/token.js'
import { upload } from '../utils/upload.js'

const router = Router()
const TOKEN_COOKIE = 'traivel_auth_token'

function getCookieOptions () {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 24 * 7 // 7 days
  }
}

function buildProfile (userRow) {
  return {
    id: userRow.id,
    email: userRow.email,
    nickname: userRow.nickname,
    profileImage: userRow.profile_image || null,
    introduction: userRow.introduction || ''
  }
}

async function findUserById (client, id) {
  const result = await client.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id])
  return result.rows[0] || null
}

router.post('/signup', async (req, res) => {
  const { id, email, nickname, password } = req.body || {}

  if (!id || !email || !nickname || !password) {
    return res.status(400).json({ message: '모든 정보를 입력해 주세요.' })
  }

  try {
    const client = await connectPostgres()

    const existing = await findUserById(client, id)
    if (existing) {
      return res.status(409).json({ message: '이미 사용 중인 ID입니다.' })
    }

    const emailUsed = await client.query('SELECT 1 FROM users WHERE email = $1', [email])
    if (emailUsed.rowCount > 0) {
      return res.status(409).json({ message: '이미 사용 중인 이메일입니다.' })
    }

    const passwordHash = await bcrypt.hash(password)
    const inserted = await client.query(
      'INSERT INTO users (id, email, nickname, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, email, nickname, passwordHash]
    )

    const user = inserted.rows[0]
    const token = signToken(buildProfile(user))
    res.cookie(TOKEN_COOKIE, token, getCookieOptions())

    res.json({ user: buildProfile(user), token })
  } catch (error) {
    console.error('Signup failed', error)
    res.status(500).json({ message: '회원가입 중 오류가 발생했습니다.' })
  }
})

router.post('/login', async (req, res) => {
  const { id, password } = req.body || {}
  if (!id || !password) {
    return res.status(400).json({ message: 'ID와 PASSWORD를 모두 입력해 주세요.' })
  }

  try {
    const client = await connectPostgres()
    const user = await findUserById(client, id)

    if (!user) {
      return res.status(401).json({ message: 'ID 또는 PASSWORD가 올바르지 않습니다.' })
    }

    const match = await bcrypt.compare(password, user.password_hash)
    if (!match) {
      return res.status(401).json({ message: 'ID 또는 PASSWORD가 올바르지 않습니다.' })
    }

    const token = signToken(buildProfile(user))
    res.cookie(TOKEN_COOKIE, token, getCookieOptions())
    res.json({ user: buildProfile(user), token })
  } catch (error) {
    console.error('Login failed', error)
    res.status(500).json({ message: '로그인 중 오류가 발생했습니다.' })
  }
})

router.post('/logout', (req, res) => {
  res.clearCookie(TOKEN_COOKIE, getCookieOptions())
  res.json({ message: '로그아웃되었습니다.' })
})

router.get('/me', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '인증되지 않았습니다.' })
  }

  try {
    const payload = verifyToken(token)
    const client = await connectPostgres()
    const user = await findUserById(client, payload.id)

    if (!user) {
      res.clearCookie(TOKEN_COOKIE, getCookieOptions())
      return res.status(401).json({ message: '인증되지 않았습니다.' })
    }

    res.json({ user: buildProfile(user) })
  } catch (error) {
    console.error('Token validation failed', error)
    res.clearCookie(TOKEN_COOKIE, getCookieOptions())
    res.status(401).json({ message: '인증되지 않았습니다.' })
  }
})

router.post('/profile-image', upload.single('avatar'), async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '인증되지 않았습니다.' })
  }

  if (!req.file) {
    return res.status(400).json({ message: '이미지 파일이 없습니다.' })
  }

  try {
    const payload = verifyToken(token)
    const client = await connectPostgres()
    const imageUrl = `/uploads/${req.file.filename}`

    await client.query(
      'UPDATE users SET profile_image = $1 WHERE id = $2',
      [imageUrl, payload.id]
    )

    res.json({ message: '프로필 이미지가 변경되었습니다.', profileImage: imageUrl })
  } catch (error) {
    console.error('Profile image upload failed', error)
    res.status(500).json({ message: '프로필 이미지 변경 중 오류가 발생했습니다.' })
  }
})

router.post('/introduction', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '인증되지 않았습니다.' })
  }

  const { introduction } = req.body
  if (typeof introduction !== 'string') {
    return res.status(400).json({ message: '자기소개 내용이 올바르지 않습니다.' })
  }

  try {
    const payload = verifyToken(token)
    const client = await connectPostgres()

    await client.query(
      'UPDATE users SET introduction = $1 WHERE id = $2',
      [introduction, payload.id]
    )

    res.json({ message: '자기소개가 변경되었습니다.', introduction })
  } catch (error) {
    console.error('Introduction update failed', error)
    res.status(500).json({ message: '자기소개 변경 중 오류가 발생했습니다.' })
  }
})

router.post('/password', async (req, res) => {
  const token = req.cookies?.[TOKEN_COOKIE]
  if (!token) {
    return res.status(401).json({ message: '인증되지 않았습니다.' })
  }

  const { password } = req.body
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ message: '비밀번호를 입력해 주세요.' })
  }

  try {
    const payload = verifyToken(token)
    const client = await connectPostgres()
    const passwordHash = await bcrypt.hash(password)

    await client.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2',
      [passwordHash, payload.id]
    )

    res.json({ message: '비밀번호가 변경되었습니다.' })
  } catch (error) {
    console.error('Password update failed', error)
    res.status(500).json({ message: '비밀번호 변경 중 오류가 발생했습니다.' })
  }
})

export default router
