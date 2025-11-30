import './config/env.js'
import app from './app.js'
import { connectPostgres, ensureUsersTable } from './utils/postgres.js'
import { connectRedis } from './utils/redis.js'

const PORT = process.env.PORT || 4000

async function start () {
  try {
    await connectPostgres()
    await ensureUsersTable()
    await connectRedis()

    app.listen(PORT, () => {
      console.log(`API server listening on port ${PORT}`)
    })
  } catch (error) {
    console.error('Failed to start server', error)
    process.exit(1)
  }
}

start()
