import { useEffect, useState } from 'react'
import { API_BASE_URL } from '../services/api'

// What the API says it runs as (GET /health). The API decides, not this build, so a panel pointed at the test API
// always shows "PRUEBAS".
type ApiEnvironment = 'production' | 'staging' | 'development'

const STORAGE_KEY = 'gymgo:api-environment'
const BANNER_HEIGHT = '28px'
const LABELS: Partial<Record<ApiEnvironment, string>> = {
  staging: 'PRUEBAS · datos de prueba',
  development: 'DESARROLLO · API local',
}
const KNOWN = new Set<string>(['production', 'staging', 'development'])

function savedEnvironment(): ApiEnvironment | null {
  const saved = localStorage.getItem(STORAGE_KEY)
  return saved && KNOWN.has(saved) ? (saved as ApiEnvironment) : null
}

/** A fixed amber strip on top of every page when the API is not production; the layouts leave room for it. */
function EnvironmentBanner() {
  const [environment, setEnvironment] = useState<ApiEnvironment | null>(savedEnvironment)

  useEffect(() => {
    const origin = API_BASE_URL.replace(/\/api\/?$/, '')
    fetch(`${origin}/health`, { cache: 'no-store' })
      .then((response) => response.json())
      .then((body: { environment?: unknown }) => {
        if (typeof body.environment !== 'string' || !KNOWN.has(body.environment)) return
        localStorage.setItem(STORAGE_KEY, body.environment)
        setEnvironment(body.environment as ApiEnvironment)
      })
      .catch(() => undefined)
  }, [])

  const label = environment ? LABELS[environment] : undefined

  useEffect(() => {
    const root = document.documentElement
    const baseTitle = document.title.replace(/^\[(PRUEBAS|DESARROLLO)\] /, '')
    root.style.setProperty('--env-banner-h', label ? BANNER_HEIGHT : '0px')
    document.title = label ? `[${environment === 'staging' ? 'PRUEBAS' : 'DESARROLLO'}] ${baseTitle}` : baseTitle
  }, [environment, label])

  if (!label) return null
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center bg-amber-700 text-xs font-extrabold tracking-widest text-white"
      style={{ height: BANNER_HEIGHT }}
    >
      {label}
    </div>
  )
}

export default EnvironmentBanner
