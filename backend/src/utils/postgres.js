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

export async function ensureUsersTable () {
  const client = await connectPostgres()

  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(50) PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      nickname VARCHAR(100) NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `)
}

export function getPostgresPool () {
  if (!pool) {
    throw new Error('PostgreSQL pool has not been initialized')
  }

  return pool
}
