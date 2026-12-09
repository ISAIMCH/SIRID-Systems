import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bug,
  CheckCircle2,
  DoorOpen,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Stethoscope,
  Users as UsersIcon,
  XCircle,
} from 'lucide-react'
import {
  getOrganizationDiagnostics,
  getPlatformErrors,
  getPlatformHealth,
  getPlatformIncidents,
  getPlatformOrganizations,
  type OrganizationDiagnostics,
  type PlatformErrorEntry,
  type PlatformHealth,
  type PlatformIncident,
  type PlatformOrganization,
} from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Badge, { type BadgeTone } from '../components/ui/Badge'
import EmptyState from '../components/ui/EmptyState'
import { errorAlert, fieldClass, labelClass, secondaryButton } from '../components/ui/styles'

const HEALTH_REFRESH_MS = 30_000
const DEVICE_SILENT_MS = 24 * 60 * 60 * 1000

const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

function formatDateTime(value: string | null) {
  return value ? new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
}

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days) return `${days} d ${hours} h`
  if (hours) return `${hours} h ${minutes} min`
  return `${minutes} min`
}

const OVERALL: Record<PlatformHealth['status'], { label: string; tone: BadgeTone }> = {
  ok: { label: 'Todo funciona', tone: 'success' },
  degraded: { label: 'Funciona con fallas', tone: 'warning' },
  down: { label: 'Caída', tone: 'danger' },
}

function ServiceRow({ label, status, detail }: { label: string; status: string; detail?: string }) {
  const tone: BadgeTone = status === 'ok' ? 'success' : status === 'down' ? 'danger' : 'warning'
  const text = status === 'ok' ? 'Bien' : status === 'down' ? 'Caído' : 'Sin configurar'
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{label}</p>
        {detail && <p className="text-xs text-slate-500">{detail}</p>}
      </div>
      <Badge tone={tone}>{text}</Badge>
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-4 py-3">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-bold leading-none text-ink tabular">{value}</dd>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

// API, database and essential services, refreshed every 30 s while the page is open.
function HealthPanel() {
  const [health, setHealth] = useState<PlatformHealth | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setHealth(await getPlatformHealth())
      setError(null)
    } catch (requestError) {
      setError(message(requestError, 'La API no respondió.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), HEALTH_REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  const overall = health ? OVERALL[health.status] : null
  return (
    <Panel
      title="Estado de la API"
      icon={Activity}
      description={health ? `Actualizado ${formatDateTime(health.time)} · se refresca cada 30 s` : 'Consultando…'}
      actions={(
        <>
          {overall && <Badge tone={overall.tone}>{overall.label}</Badge>}
          <button className={secondaryButton} type="button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : ''} /> Actualizar
          </button>
        </>
      )}
    >
      {error && <p className={errorAlert} role="alert">{error}</p>}
      {health && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <ServiceRow label="API" status={health.checks.api.status} detail={`Encendida hace ${formatUptime(health.uptimeSeconds)} · Node ${health.process.node}`} />
            <ServiceRow label="Base de datos" status={health.checks.database.status} detail={health.checks.database.latencyMs !== null ? `Responde en ${health.checks.database.latencyMs} ms` : 'Sin respuesta'} />
            <ServiceRow label="Correo" status={health.checks.mail.status} detail="Códigos, recordatorios y avisos" />
            <ServiceRow label="Almacenamiento" status={health.checks.storage.status} detail="Documentos e imágenes (R2)" />
            <ServiceRow label="Pagos" status={health.checks.payments.status} detail={health.checks.payments.mode === 'simulated' ? 'Modo simulado' : 'Stripe'} />
            <ServiceRow label="Alertas por correo" status={health.alerts.email === 'configured' ? 'ok' : 'not_configured'} detail="ALERT_EMAIL en Render" />
          </div>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={`Peticiones (${health.metrics.windowMinutes} min)`} value={health.metrics.requests} />
            <Stat label="Errores del servidor" value={health.metrics.serverErrors} hint={`${(health.metrics.errorRate * 100).toFixed(1)} % de las peticiones`} />
            <Stat label="Tiempo de respuesta típico" value={health.metrics.latencyMs.p50 !== null ? `${Math.round(health.metrics.latencyMs.p50)} ms` : '—'} hint={health.metrics.latencyMs.p95 !== null ? `95 % en menos de ${Math.round(health.metrics.latencyMs.p95)} ms` : undefined} />
            <Stat label="Memoria" value={`${health.process.rssMb} MB`} hint={`${health.process.heapUsedMb} MB en uso por JavaScript`} />
          </dl>
        </div>
      )}
    </Panel>
  )
}

function DeviceStatus({ device, now }: { device: OrganizationDiagnostics['gyms'][number]['devices'][number]; now: number }) {
  if (device.revokedAt) return <Badge tone="neutral">Dado de baja</Badge>
  if (!device.lastSeenAt) return <Badge tone="warning">Nunca se conectó</Badge>
  if (now - new Date(device.lastSeenAt).getTime() > DEVICE_SILENT_MS) return <Badge tone="danger">Sin contacto</Badge>
  return <Badge tone="success">Activo</Badge>
}

function GymDiagnosis({ gym, now }: { gym: OrganizationDiagnostics['gyms'][number]; now: number }) {
  const { access, live } = gym
  return (
    <article className="rounded-xl border border-slate-200 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-ink">{gym.name}</h3>
        <div className="flex flex-wrap gap-2">
          {!gym.isActive && <Badge tone="danger">Desactivada</Badge>}
          <Badge tone="neutral">Última entrada: {formatDateTime(access.lastEventAt)}</Badge>
        </div>
      </header>

      <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Entradas 24 h" value={access.checkIns24h} hint={`${access.checkIns} en 7 días`} />
        <Stat label="Rechazos 24 h" value={access.denied24h} hint={`${access.denied} en 7 días`} />
        <Stat label="Por torniquete / recepción" value={`${access.byDevice} / ${access.byStaff}`} hint="Entradas de 7 días" />
        <Stat label="QR sin datos" value={access.offlinePass} hint="Entradas de 7 días" />
      </dl>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Torniquetes</p>
          {gym.devices.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Sin torniquetes: recepción registra las entradas.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {gym.devices.map((device) => (
                <li className="flex items-center justify-between gap-3 py-2" key={device.id}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{device.name}</p>
                    <p className="text-xs text-slate-500">Clave {device.keyPreview}… · último contacto {formatDateTime(device.lastSeenAt)}</p>
                  </div>
                  <DeviceStatus device={device} now={now} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Motivos de rechazo (7 días)</p>
          {access.deniedReasons.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Sin rechazos.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {access.deniedReasons.map((reason) => (
                <li className="flex items-start justify-between gap-3 text-sm" key={reason.code ?? 'sin-codigo'}>
                  <span className="text-slate-700">{reason.message ?? reason.code ?? 'Sin motivo'}</span>
                  <span className="shrink-0 font-semibold tabular text-ink">{reason.count}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-500">Conectados ahora (tiempo real)</p>
          <p className="mt-2 flex items-center gap-2 text-sm text-slate-700">
            <Radio size={14} aria-hidden className="text-slate-500" />
            {live.available
              ? `Recepción ${live.reception} · Gerencia ${live.managers} · Coaches ${live.coaches}`
              : 'No disponible en este servidor.'}
          </p>
        </div>
      </div>
    </article>
  )
}

// One organization: plain-language findings first, then each branch's turnstiles, entries and live connections.
function OrganizationPanel({ organizations }: { organizations: PlatformOrganization[] }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const organizationId = searchParams.get('org') ?? ''
  const [diagnostics, setDiagnostics] = useState<OrganizationDiagnostics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (id: string) => {
    setLoading(true)
    setError(null)
    try {
      setDiagnostics(await getOrganizationDiagnostics(id))
    } catch (requestError) {
      setDiagnostics(null)
      setError(message(requestError, 'No se pudo diagnosticar la organización.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (organizationId) void load(organizationId)
  }, [organizationId, load])

  return (
    <Panel
      title="Diagnóstico de un gimnasio"
      icon={Stethoscope}
      description="Plan, sucursales, torniquetes, entradas y errores de una organización. Solo cifras: no muestra a los socios."
      actions={organizationId ? (
        <button className={secondaryButton} type="button" onClick={() => void load(organizationId)} disabled={loading}>
          <RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : ''} /> Actualizar
        </button>
      ) : undefined}
    >
      <div className="sm:max-w-md">
        <label className={labelClass} htmlFor="support-organization">Organización</label>
        <select
          className={fieldClass}
          id="support-organization"
          value={organizationId}
          onChange={(event) => setSearchParams(event.target.value ? { org: event.target.value } : {}, { replace: true })}
        >
          <option value="">Elige una organización…</option>
          {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
        </select>
      </div>

      {error && <p className={`${errorAlert} mt-4`} role="alert">{error}</p>}
      {loading && !diagnostics && <p className="mt-4 text-sm text-slate-500">Revisando…</p>}

      {diagnostics && diagnostics.organization.id === organizationId && (
        <div className="mt-5 space-y-5">
          {diagnostics.findings.length === 0 ? (
            <p className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 size={16} aria-hidden /> Sin problemas detectados.
            </p>
          ) : (
            <ul className="space-y-2" aria-label="Problemas detectados">
              {diagnostics.findings.map((finding) => (
                <li
                  className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${finding.level === 'error' ? 'border-red-100 bg-red-50 text-red-700' : 'border-amber-100 bg-amber-50 text-amber-800'}`}
                  key={finding.message}
                >
                  {finding.level === 'error' ? <XCircle className="mt-0.5 shrink-0" size={16} aria-hidden /> : <AlertTriangle className="mt-0.5 shrink-0" size={16} aria-hidden />}
                  {finding.message}
                </li>
              ))}
            </ul>
          )}

          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Clientes" value={diagnostics.people.clients} />
            <Stat label="Membresías activas" value={diagnostics.people.activeMemberships} />
            <Stat label="Personal" value={diagnostics.people.staff} />
            <Stat label="Con notificaciones" value={diagnostics.people.pushEnabledClients} hint="Clientes con la app y avisos activados" />
            <Stat label="Por migrar" value={diagnostics.people.legacyPending} hint="Socios del sistema anterior" />
            <Stat label="Errores 24 h" value={diagnostics.errors.last24h} hint={`${diagnostics.errors.last7d} en 7 días`} />
          </dl>

          <div className="space-y-4">
            {diagnostics.gyms.length === 0
              ? <EmptyState icon={DoorOpen} title="Sin sucursales">La organización todavía no crea su primera sucursal.</EmptyState>
              : diagnostics.gyms.map((gym) => <GymDiagnosis gym={gym} now={new Date(diagnostics.generatedAt).getTime()} key={gym.id} />)}
          </div>

          {diagnostics.errors.latest.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Últimos errores de esta organización</p>
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {diagnostics.errors.latest.map((entry) => (
                  <li className="px-4 py-2.5 text-sm" key={entry.id}>
                    <p className="font-medium text-ink"><span className="font-mono text-xs text-slate-500">{entry.method} {entry.path}</span> · {entry.status ?? '—'}</p>
                    <p className="text-slate-600">{entry.message}</p>
                    <p className="text-xs text-slate-400">{formatDateTime(entry.createdAt)} · ID {entry.id}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-slate-400">Diagnóstico generado {formatDateTime(diagnostics.generatedAt)}.</p>
        </div>
      )}
    </Panel>
  )
}

function IncidentsPanel() {
  const [incidents, setIncidents] = useState<PlatformIncident[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getPlatformIncidents(30)
      .then((result) => setIncidents(result.incidents))
      .catch((requestError: unknown) => setError(message(requestError, 'No se pudo cargar el historial.')))
  }, [])

  return (
    <Panel title="Historial de incidencias" icon={ShieldAlert} description="Base de datos caída y recuperada, ráfagas de errores y caídas de la API. Se guardan aunque no haya correo de alertas.">
      {error && <p className={errorAlert} role="alert">{error}</p>}
      {incidents && incidents.length === 0 && <EmptyState icon={CheckCircle2} title="Sin incidencias">Cuando la API detecte una falla crítica aparecerá aquí.</EmptyState>}
      {incidents && incidents.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {incidents.map((incident) => (
            <li className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between" key={incident._id}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{incident.subject}</p>
                <p className="whitespace-pre-line break-words text-xs text-slate-500">{incident.detail.slice(0, 300)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
                {formatDateTime(incident.occurredAt)}
                <Badge tone={incident.emailed ? 'info' : 'neutral'}>{incident.emailed ? 'Correo enviado' : 'Sin correo'}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// The server error log. People see an error id on screen; support pastes it here to find the exact failure.
function ErrorsPanel({ organizations }: { organizations: PlatformOrganization[] }) {
  const [errorId, setErrorId] = useState('')
  const [organizationId, setOrganizationId] = useState('')
  const [entries, setEntries] = useState<PlatformErrorEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (filters: { id?: string; organizationId?: string }) => {
    setLoading(true)
    setError(null)
    try {
      setEntries((await getPlatformErrors({ ...filters, limit: 50 })).errors)
    } catch (requestError) {
      setError(message(requestError, 'No se pudo cargar el registro de errores.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load({}) }, [load])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const id = errorId.trim()
    if (id && !/^[a-f\d]{24}$/i.test(id)) {
      setError('El ID de error tiene 24 caracteres (letras a-f y números).')
      return
    }
    void load({ id: id || undefined, organizationId: organizationId || undefined })
  }

  return (
    <Panel title="Registro de errores" icon={Bug} description="Errores 5xx y fallas del proceso, del más reciente al más antiguo. Se guardan los últimos 5 000.">
      <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={search}>
        <div>
          <label className={labelClass} htmlFor="support-error-id">ID de error</label>
          <input className={`${fieldClass} font-mono`} id="support-error-id" value={errorId} onChange={(event) => setErrorId(event.target.value)} placeholder="El que vio la persona" />
        </div>
        <div>
          <label className={labelClass} htmlFor="support-error-org">Organización</label>
          <select className={fieldClass} id="support-error-org" value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
            <option value="">Todas</option>
            {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select>
        </div>
        <button className={secondaryButton} type="submit" disabled={loading}><Search size={16} aria-hidden /> Buscar</button>
      </form>

      {error && <p className={`${errorAlert} mt-4`} role="alert">{error}</p>}
      {entries && entries.length === 0 && <div className="mt-4"><EmptyState icon={CheckCircle2} title="Sin errores">No hay errores con esos filtros.</EmptyState></div>}
      {entries && entries.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {entries.map((entry) => (
            <li className="px-4 py-3" key={entry._id}>
              <details>
                <summary className="cursor-pointer list-none">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={entry.source === 'process' ? 'danger' : 'warning'}>{entry.source === 'process' ? 'Proceso' : entry.source === 'app' ? 'App' : entry.status ?? 'Error'}</Badge>
                    {entry.path && <span className="font-mono text-xs text-slate-600">{entry.method} {entry.path}</span>}
                    {entry.organizationName && <Badge tone="neutral">{entry.organizationName}</Badge>}
                  </div>
                  <p className="mt-1 break-words text-sm text-ink">{entry.message || 'Sin mensaje'}</p>
                  <p className="text-xs text-slate-400">{formatDateTime(entry.createdAt)} · ID {entry._id}</p>
                </summary>
                {entry.stack && <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{entry.stack}</pre>}
              </details>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// F4 4.6: SIRID support tools, so a gym's problem is diagnosed from here instead of Render and the database.
function PlatformSupport() {
  const [organizations, setOrganizations] = useState<PlatformOrganization[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getPlatformOrganizations()
      .then((result) => setOrganizations([...result.organizations].sort((a, b) => a.name.localeCompare(b.name, 'es'))))
      .catch((requestError: unknown) => setError(message(requestError, 'No se pudieron cargar las organizaciones.')))
  }, [])

  return (
    <section className="min-h-screen bg-canvas px-4 py-8 sm:px-8 sm:py-10">
      <PageHeader eyebrow="SIRID" title="Soporte" description="Estado de la API, diagnóstico de cada gimnasio, incidencias y errores del servidor." />
      {error && <p className={`${errorAlert} mt-6`} role="alert">{error}</p>}
      <div className="mt-6 space-y-6">
        <HealthPanel />
        <OrganizationPanel organizations={organizations} />
        <div className="grid gap-6 xl:grid-cols-2">
          <IncidentsPanel />
          <ErrorsPanel organizations={organizations} />
        </div>
      </div>
      <p className="mt-6 flex items-start gap-2 text-xs text-slate-500">
        <UsersIcon className="mt-0.5 shrink-0" size={14} aria-hidden />
        Si la API entera no responde, esta página tampoco carga: para eso está el monitor externo contra /health.
      </p>
    </section>
  )
}

export default PlatformSupport
