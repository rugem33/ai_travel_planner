import dotenv from 'dotenv'
import pg from 'pg'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

dotenv.config({ path: path.join(__dirname, '../.env.development') })

const host = process.env.POSTGRES_HOST === 'postgres' ? 'localhost' : process.env.POSTGRES_HOST
const port = process.env.POSTGRES_HOST === 'postgres' ? 5433 : (Number(process.env.POSTGRES_PORT) || 5432)

async function run() {
  const pool = new pg.Pool({
    host: host,
    port: port,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB
  })

  try {
    console.log('Checking for type column...')
    const res = await pool.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name='itineraries' AND column_name='type';
    `)
    
    if (res.rows.length === 0) {
      console.log('Adding type column...')
      // Default to 'saved' for existing records so they show up? 
      // Or 'shared'? Most existing ones might be tests. 
      // Let's default to 'saved' to be safe, or 'unknown'.
      // User said "Only registered". If I default to 'saved', old ones appear.
      await pool.query("ALTER TABLE itineraries ADD COLUMN type VARCHAR(20) DEFAULT 'saved';")
      console.log('Type column added.')
    } else {
      console.log('Type column already exists.')
    }
  } catch (err) {
    console.error('Error:', err)
  } finally {
    await pool.end()
  }
}

run()
