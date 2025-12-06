import express from 'express'
import cors from 'cors'
import path from 'path'
import { fileURLToPath } from 'url'
import axios from 'axios'
import apiRouter from './routes/index.js'
import { cookieParser } from './utils/cookies.js'

const app = express()

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const staticRoot = path.resolve(__dirname, '../../frontend')

const corsOrigin = process.env.FRONTEND_ORIGIN || true
app.use(cors({ origin: corsOrigin, credentials: true }))
app.use(cookieParser)
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))
app.use('/uploads', express.static(path.resolve(__dirname, '../uploads')))
app.use(express.static(staticRoot))

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.get('/proxy-image', async (req, res) => {
  const { url } = req.query
  if (!url) return res.status(400).send('URL is required')

  try {
    const response = await axios({
      url,
      method: 'GET',
      responseType: 'stream'
    })

    res.set('Content-Type', response.headers['content-type'])
    response.data.pipe(res)
  } catch (error) {
    console.error('Proxy error:', error.message)
    res.status(500).send('Error fetching image')
  }
})

app.use('/api', apiRouter)

export default app
