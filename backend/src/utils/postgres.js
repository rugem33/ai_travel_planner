import pg from 'pg'

let pool

export async function connectPostgres () {
  if (pool) {
    return pool
  }

  pool = new pg.Pool({
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT) || 5432,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB
  })

  pool.on('error', (err) => {
    console.error('PostgreSQL client error', err)
  })

  await pool.query('SELECT 1')

  console.log('Connected to PostgreSQL')
  return pool
}

export function getPostgresPool () {
  if (!pool) {
    throw new Error('PostgreSQL pool has not been initialized')
  }

  return pool
}
