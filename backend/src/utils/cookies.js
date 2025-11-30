export function cookieParser (req, _res, next) {
  const raw = req.headers?.cookie
  req.cookies = {}

  if (raw) {
    raw.split(';').forEach((part) => {
      const [key, ...rest] = part.split('=')
      if (!key) return
      req.cookies[key.trim()] = decodeURIComponent(rest.join('='))
    })
  }

  next()
}
