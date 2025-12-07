import { Router } from 'express'
import bcrypt from '../utils/bcrypt.js'
import { connectPostgres } from '../utils/postgres.js'
import { signToken, verifyToken } from '../utils/token.js'
import { upload } from '../utils/upload.js'

const router = Router()
const TOKEN_COOKIE = 'traivel_auth_token'

// 쿠키 옵션 설정 함수 (보안 및 유효기간 설정)
function getCookieOptions () {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 24 * 7 // 7일
  }
}

// 사용자 프로필 객체 생성 함수
function buildProfile (userRow) {
  let profileImage = userRow.profile_image || null
  // DB에 이미지 데이터가 있는 경우 해당 이미지를 조회할 수 있는 URL 생성
  if (userRow.profile_image_data) {
    profileImage = `/api/auth/profile-image/${userRow.id}`
  }
  return {
    id: userRow.id,
    email: userRow.email,
    nickname: userRow.nickname,
    profileImage: profileImage,
    introduction: userRow.introduction || ''
  }
}

// ID로 사용자 조회 함수
async function findUserById (client, id) {
  const result = await client.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id])
  return result.rows[0] || null
}

// 회원가입 라우트
router.post('/signup', async (req, res) => {
  const { id, email, nickname, password } = req.body || {}

  // 필수 입력값 검증
  if (!id || !email || !nickname || !password) {
    return res.status(400).json({ message: '모든 정보를 입력해 주세요.' })
  }

  try {
    const client = await connectPostgres()

    // ID 중복 확인
    const existing = await findUserById(client, id)
    if (existing) {
      return res.status(409).json({ message: '이미 사용 중인 ID입니다.' })
    }

    // 이메일 중복 확인
    const emailUsed = await client.query('SELECT 1 FROM users WHERE email = $1', [email])
    if (emailUsed.rowCount > 0) {
      return res.status(409).json({ message: '이미 사용 중인 이메일입니다.' })
    }

    // 비밀번호 해싱 및 사용자 정보 저장
    const passwordHash = await bcrypt.hash(password)
    const inserted = await client.query(
      'INSERT INTO users (id, email, nickname, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, email, nickname, passwordHash]
    )

    const user = inserted.rows[0]
    // JWT 토큰 생성 및 쿠키 설정
    const token = signToken(buildProfile(user))
    res.cookie(TOKEN_COOKIE, token, getCookieOptions())

    res.json({ user: buildProfile(user), token })
  } catch (error) {
    console.error('Signup failed', error)
    res.status(500).json({ message: '회원가입 중 오류가 발생했습니다.' })
  }
})

// 로그인 라우트
router.post('/login', async (req, res) => {
  const { id, password } = req.body || {}
  if (!id || !password) {
    return res.status(400).json({ message: 'ID와 PASSWORD를 모두 입력해 주세요.' })
  }

  try {
    const client = await connectPostgres()
    const user = await findUserById(client, id)

    // 사용자 존재 여부 확인
    if (!user) {
      return res.status(401).json({ message: 'ID 또는 PASSWORD가 올바르지 않습니다.' })
    }

    // 비밀번호 일치 여부 확인
    const match = await bcrypt.compare(password, user.password_hash)
    if (!match) {
      return res.status(401).json({ message: 'ID 또는 PASSWORD가 올바르지 않습니다.' })
    }

    // JWT 토큰 생성 및 쿠키 설정
    const token = signToken(buildProfile(user))
    res.cookie(TOKEN_COOKIE, token, getCookieOptions())
    res.json({ user: buildProfile(user), token })
  } catch (error) {
    console.error('Login failed', error)
    res.status(500).json({ message: '로그인 중 오류가 발생했습니다.' })
  }
})

// 로그아웃 라우트
router.post('/logout', (req, res) => {
  res.clearCookie(TOKEN_COOKIE, getCookieOptions())
  res.json({ message: '로그아웃되었습니다.' })
})

// 현재 로그인한 사용자 정보 조회 라우트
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

// 프로필 이미지 업로드 라우트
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
    
    // 이미지 데이터를 DB에 저장 (바이너리 데이터 및 MIME 타입)
    await client.query(
      'UPDATE users SET profile_image_data = $1, profile_image_mime = $2 WHERE id = $3',
      [req.file.buffer, req.file.mimetype, payload.id]
    )

    const imageUrl = `/api/auth/profile-image/${payload.id}`
    res.json({ message: '프로필 이미지가 변경되었습니다.', profileImage: imageUrl })
  } catch (error) {
    console.error('Profile image upload failed', error)
    res.status(500).json({ message: '프로필 이미지 변경 중 오류가 발생했습니다.' })
  }
})

// 프로필 이미지 조회 라우트 (DB 저장된 이미지 서빙)
router.get('/profile-image/:id', async (req, res) => {
  const { id } = req.params
  try {
    const client = await connectPostgres()
    const result = await client.query('SELECT profile_image_data, profile_image_mime FROM users WHERE id = $1', [id])
    
    if (result.rows.length === 0 || !result.rows[0].profile_image_data) {
      return res.status(404).send('Image not found')
    }

    const { profile_image_data, profile_image_mime } = result.rows[0]
    // 적절한 Content-Type 헤더 설정 후 이미지 데이터 전송
    res.setHeader('Content-Type', profile_image_mime || 'image/jpeg')
    res.send(profile_image_data)
  } catch (error) {
    console.error('Failed to fetch profile image', error)
    res.status(500).send('Error fetching image')
  }
})

// 자기소개 수정 라우트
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

// 비밀번호 변경 라우트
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
