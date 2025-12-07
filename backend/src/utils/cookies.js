// 쿠키 파싱 미들웨어
export function cookieParser (req, _res, next) {
  const raw = req.headers?.cookie
  req.cookies = {}

  if (raw) {
    // 세미콜론으로 구분된 쿠키 문자열 파싱
    raw.split(';').forEach((part) => {
      const [key, ...rest] = part.split('=')
      if (!key) return
      // URL 디코딩하여 키-값 쌍 저장
      req.cookies[key.trim()] = decodeURIComponent(rest.join('='))
    })
  }

  next()
}
