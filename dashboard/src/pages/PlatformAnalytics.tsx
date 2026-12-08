import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Activity, AlertTriangle, BarChart3, CalendarRange, Download, Dumbbell, LineChart, NotebookPen, RefreshCw, Smartphone, Trash2, Users as UsersIcon } from 'lucide-react'
import {
  deleteAnalyticsBaselineEntry,
  downloadAnalyticsCsv,
  getAnalyticsBaselineEntries,
  getAnalyticsFilters,
  getAnalyticsReport,
  saveAnalyticsBaselineEntry,
  type AnalyticsBaselineEntry,
  type AnalyticsCell,
  type AnalyticsFilterOrganization,
  type AnalyticsQuery,
  type AnalyticsReport,
  type AnalyticsReportName,
  type AnalyticsTable,
} from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Badge from '../components/ui/Badge'
import EmptyState from '../components/ui/EmptyState'
import KpiCard from '../components/ui/KpiCard'
import BarChart from '../components/charts/BarChart'
import {
  errorAlert, fieldClass, hintClass, iconButton, labelClass, primaryButton, secondaryButton, successAlert, tableHeadClass, tdClass, thClass,
} from '../components/ui/styles'

const REPORT_NAMES: AnalyticsReportName[] = ['adoption', 'impact', 'cohorts', 'baseline', 'features', 'workouts']

const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

// YYYY-MM-DD in the browser's local calendar.
function isoDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const today = () => isoDay(new Date())
const daysAgo = (days: number) => isoDay(new Date(Date.now() - days * 86_400_000))

// Event types as the panel names them.
const FEATURE_LABELS: Record<string, string> = {
  app_open: 'Abrir la app',
  screen_view: 'Pantalla',
  workout_started: 'Entrenamiento iniciado',
  workout_completed: 'Entrenamiento terminado',
  workout_discarded: 'Entrenamiento descartado',
  workout_sync_failed: 'Sincronización fallida',
  routine_created: 'Rutina propia creada',
  suggestion_requested: 'Sugerencia pedida',
  suggestion_used: 'Sugerencia usada',
  progress_tab_viewed: 'Pestaña de progreso',
  exercise_detail_viewed: 'Detalle de ejercicio',
  share_card_created: 'Tarjeta compartida',
  rank_up_seen: 'Subida de rango vista',
  quick_access_tapped: 'Acceso rápido',
}

const isPercentColumn = (key: string) => key.startsWith('percent') || key === 'renewalRate' || /^week\d+$/.test(key)

function formatCell(key: string, value: AnalyticsCell) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'number') return `${value.toLocaleString('es-MX')}${isPercentColumn(key) ? ' %' : ''}`
  if (key === 'type') return FEATURE_LABELS[value] ?? value
  return value
}

// One report table with its CSV download.
function ReportTable({ report, tableKey, table, query, description, icon }: {
  report: AnalyticsReportName
  tableKey: string
  table: AnalyticsTable
  query: AnalyticsQuery
  description?: string
  icon?: typeof Activity
}) {
  const [isDownloading, setIsDownloading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function download() {
    setError(null)
    setIsDownloading(true)
    try {
      await downloadAnalyticsCsv(report, tableKey, query)
    } catch (requestError) {
      setError(message(requestError, 'No se pudo exportar.'))
    } finally {
      setIsDownloading(false)
    }
  }

  return (
    <Panel
      title={table.title}
      description={description}
      icon={icon}
      actions={(
        <button className={secondaryButton} type="button" onClick={() => void download()} disabled={isDownloading || table.rows.length === 0}>
          <Download size={16} aria-hidden /> {isDownloading ? 'Exportando...' : 'CSV'}
        </button>
      )}
    >
      {error && <p className={`${errorAlert} mb-4`}>{error}</p>}
      {table.rows.length === 0 ? (
        <EmptyState icon={BarChart3} title="Sin datos">No hay datos para estos filtros.</EmptyState>
      ) : (
        <div className="-mx-5 overflow-x-auto sm:-mx-6">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className={tableHeadClass}>
              <tr>{table.columns.map((column) => <th className={thClass} key={column.key} scope="col">{column.label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.rows.map((row, index) => (
                <tr key={index}>
                  {table.columns.map((column) => (
                    <td className={`${tdClass} tabular ${column.key === table.columns[0].key ? 'font-medium text-ink' : 'text-slate-600'}`} key={column.key}>
                      {formatCell(column.key, row[column.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

const numeric = (value: AnalyticsCell) => (typeof value === 'number' ? value : null)

// Two groups side by side on one measure, as horizontal bars; "<5" groups show the text instead of a bar.
function Comparison({ title, unit, rows, field }: { title: string; unit: string; rows: Record<string, AnalyticsCell>[]; field: string }) {
  const values = rows.map((row) => numeric(row[field]))
  const max = Math.max(...values.map((value) => value ?? 0), 0.0001)
  return (
    <figure className="rounded-xl bg-slate-50 p-4">
      <figcaption className="text-sm font-semibold text-ink">{title}</figcaption>
      <div className="mt-3 space-y-3">
        {rows.map((row, index) => {
          const value = values[index]
          return (
            <div key={String(row.group)}>
              <div className="flex justify-between text-xs text-slate-500">
                <span>{String(row.group)}</span>
                <span className="tabular font-semibold text-ink">{value === null ? formatCell(field, row[field]) : `${value.toLocaleString('es-MX')} ${unit}`}</span>
              </div>
              <div className="mt-1 h-2.5 rounded-full bg-white">
                <div className={`h-2.5 rounded-full ${index === 0 ? 'bg-emerald-500' : 'bg-slate-400'}`} style={{ width: value === null ? 0 : `${(value / max) * 100}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </figure>
  )
}

function Notes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  return <ul className="space-y-1 text-xs text-slate-500">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
}

// SIRID types the baseline each gym brings from its notebook or Excel, one organization and month at a time.
function BaselineCapture({ organizations, onSaved }: { organizations: AnalyticsFilterOrganization[]; onSaved: () => void }) {
  const [organizationId, setOrganizationId] = useState('')
  const [month, setMonth] = useState('')
  const [values, setValues] = useState({ activeMembers: '', newMembers: '', churned: '' })
  const [note, setNote] = useState('')
  // The entries of the organization they were loaded for, so switching organizations never shows another's.
  const [loaded, setLoaded] = useState<{ organizationId: string; entries: AnalyticsBaselineEntry[] }>({ organizationId: '', entries: [] })
  const [entriesVersion, setEntriesVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const entries = loaded.organizationId === organizationId ? loaded.entries : []

  useEffect(() => {
    if (!organizationId) return undefined
    let isCurrent = true
    getAnalyticsBaselineEntries(organizationId)
      .then((response) => { if (isCurrent) setLoaded({ organizationId, entries: response.entries }) })
      .catch((requestError: unknown) => { if (isCurrent) setError(message(requestError, 'No se pudo cargar la línea base.')) })
    return () => { isCurrent = false }
  }, [organizationId, entriesVersion])

  function edit(entry: AnalyticsBaselineEntry) {
    setMonth(entry.month)
    setValues({ activeMembers: String(entry.activeMembers), newMembers: String(entry.newMembers), churned: String(entry.churned) })
    setNote(entry.note ?? '')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSuccess(null)
    setIsSaving(true)
    try {
      await saveAnalyticsBaselineEntry({
        organizationId,
        month,
        activeMembers: Number(values.activeMembers),
        newMembers: Number(values.newMembers),
        churned: Number(values.churned),
        note: note.trim() || null,
      })
      setSuccess(`Se guardó ${month}.`)
      setEntriesVersion((value) => value + 1)
      onSaved()
    } catch (requestError) {
      setError(message(requestError, 'No se pudo guardar.'))
    } finally {
      setIsSaving(false)
    }
  }

  async function remove(entry: AnalyticsBaselineEntry) {
    if (!window.confirm(`¿Borrar la línea base de ${entry.month}?`)) return
    setError(null)
    try {
      await deleteAnalyticsBaselineEntry(entry.id)
      setEntriesVersion((value) => value + 1)
      onSaved()
    } catch (requestError) {
      setError(message(requestError, 'No se pudo borrar.'))
    }
  }

  const number = (field: keyof typeof values, label: string) => (
    <div>
      <label className={labelClass} htmlFor={`baseline-${field}`}>{label}</label>
      <input className={fieldClass} id={`baseline-${field}`} type="number" min={0} step={1} required value={values[field]} onChange={(event) => setValues((current) => ({ ...current, [field]: event.target.value }))} />
    </div>
  )

  return (
    <Panel title="Capturar línea base" icon={NotebookPen} description="Los datos de antes del piloto que trae el gimnasio (libreta o Excel). Escribir un mes que ya existe lo reemplaza.">
      <form className="grid gap-4 md:grid-cols-3 lg:grid-cols-6" onSubmit={save}>
        <div className="md:col-span-2">
          <label className={labelClass} htmlFor="baseline-org">Organización</label>
          <select className={fieldClass} id="baseline-org" required value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
            <option value="">Elige una</option>
            {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}{organization.isTest ? ' (prueba)' : ''}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="baseline-month">Mes</label>
          <input className={fieldClass} id="baseline-month" type="month" required max={today().slice(0, 7)} value={month} onChange={(event) => setMonth(event.target.value)} />
        </div>
        {number('activeMembers', 'Socios activos')}
        {number('newMembers', 'Altas')}
        {number('churned', 'Bajas')}
        <div className="md:col-span-2 lg:col-span-4">
          <label className={labelClass} htmlFor="baseline-note">Nota (opcional)</label>
          <input className={fieldClass} id="baseline-note" maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="De dónde salen los datos" />
        </div>
        <div className="flex items-end md:col-span-1 lg:col-span-2">
          <button className={`${primaryButton} w-full`} type="submit" disabled={isSaving || !organizationId}>{isSaving ? 'Guardando...' : 'Guardar mes'}</button>
        </div>
      </form>
      {error && <p className={`${errorAlert} mt-4`}>{error}</p>}
      {success && <p className={`${successAlert} mt-4`}>{success}</p>}
      {organizationId && (
        entries.length === 0 ? <p className={hintClass}>Esta organización no tiene línea base capturada.</p> : (
          <div className="-mx-5 mt-5 overflow-x-auto sm:-mx-6">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className={tableHeadClass}>
                <tr>
                  {['Mes', 'Socios activos', 'Altas', 'Bajas', 'Nota', ''].map((label) => <th className={thClass} key={label} scope="col">{label}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className={`${tdClass} font-medium text-ink`}><button className="hover:underline" type="button" onClick={() => edit(entry)}>{entry.month}</button></td>
                    <td className={`${tdClass} tabular`}>{entry.activeMembers}</td>
                    <td className={`${tdClass} tabular`}>{entry.newMembers}</td>
                    <td className={`${tdClass} tabular`}>{entry.churned}</td>
                    <td className={`${tdClass} text-slate-500`}>{entry.note ?? '—'}</td>
                    <td className={`${tdClass} text-right`}>
                      <button className={iconButton} type="button" onClick={() => void remove(entry)} aria-label={`Borrar ${entry.month}`}><Trash2 size={16} aria-hidden /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Panel>
  )
}

/**
 * SIRID's pilot analytics: app adoption, retention by cohort, attendance and renewal of app users against the rest,
 * churn and reactivations month by month next to the captured baseline, and feature use. Aggregates only.
 */
function PlatformAnalytics() {
  const [organizations, setOrganizations] = useState<AnalyticsFilterOrganization[]>([])
  const [organizationId, setOrganizationId] = useState('')
  const [gymId, setGymId] = useState('')
  const [from, setFrom] = useState(() => daysAgo(89))
  const [to, setTo] = useState(today)
  const [includeTest, setIncludeTest] = useState(false)
  const [reloadNumber, setReloadNumber] = useState(0)
  const [filtersError, setFiltersError] = useState<string | null>(null)

  const query = useMemo<AnalyticsQuery>(() => ({
    organizationId: organizationId || undefined, gymId: gymId || undefined, from, to, includeTest,
  }), [organizationId, gymId, from, to, includeTest])
  // What the last finished load was for: while it differs from the current filters, the reports are loading.
  const requestKey = `${JSON.stringify(query)}#${reloadNumber}`
  const [result, setResult] = useState<{ key: string; reports: Partial<Record<AnalyticsReportName, AnalyticsReport>>; error: string | null }>({ key: '', reports: {}, error: null })
  const isLoading = result.key !== requestKey
  const { reports } = result
  const error = filtersError ?? (isLoading ? null : result.error)

  useEffect(() => {
    getAnalyticsFilters().then(({ organizations: list }) => setOrganizations(list)).catch((requestError: unknown) => setFiltersError(message(requestError, 'No se pudieron cargar los filtros.')))
  }, [])

  useEffect(() => {
    let isCurrent = true
    Promise.all(REPORT_NAMES.map((name) => getAnalyticsReport(name, query).then((report) => [name, report] as const)))
      .then((entries) => { if (isCurrent) setResult({ key: requestKey, reports: Object.fromEntries(entries), error: null }) })
      .catch((requestError: unknown) => {
        if (isCurrent) setResult((current) => ({ key: requestKey, reports: current.reports, error: message(requestError, 'No se pudieron cargar los reportes.') }))
      })
    return () => { isCurrent = false }
  }, [query, requestKey])

  const visibleOrganizations = organizations.filter((organization) => includeTest || !organization.isTest)
  const selectedOrganization = organizations.find((organization) => organization.id === organizationId)
  const adoption = reports.adoption?.tables.adopcion
  const impact = reports.impact?.tables.impacto
  const features = reports.features?.tables.funciones
  const topFeatures = (features?.rows ?? [])
    .filter((row) => typeof row.events === 'number')
    .slice(0, 10)
    .map((row, index) => {
      const name = `${FEATURE_LABELS[String(row.type)] ?? row.type}${row.detail ? ` · ${row.detail}` : ''}`
      return { key: String(index), label: String(index + 1), name, value: row.events as number }
    })
  const leastUsed = (features?.rows ?? []).slice(-5).reverse()

  const changeOrganization = (id: string) => {
    setOrganizationId(id)
    setGymId('')
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SIRID"
        title="Analítica"
        description="Uso de la app y retención de los socios durante el piloto. Solo datos agregados: nunca la actividad de un socio con nombre."
        actions={(
          <button className={secondaryButton} type="button" onClick={() => setReloadNumber((value) => value + 1)} disabled={isLoading}>
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} aria-hidden /> Actualizar
          </button>
        )}
      />

      <Panel title="Filtros" icon={CalendarRange}>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <div>
            <label className={labelClass} htmlFor="analytics-org">Organización</label>
            <select className={fieldClass} id="analytics-org" value={organizationId} onChange={(event) => changeOrganization(event.target.value)}>
              <option value="">Todas</option>
              {visibleOrganizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}{organization.isTest ? ' (prueba)' : ''}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="analytics-gym">Sucursal</label>
            <select className={fieldClass} id="analytics-gym" value={gymId} onChange={(event) => setGymId(event.target.value)} disabled={!selectedOrganization}>
              <option value="">Todas</option>
              {selectedOrganization?.gyms.map((gym) => <option key={gym.id} value={gym.id}>{gym.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="analytics-from">Desde</label>
            <input className={fieldClass} id="analytics-from" type="date" value={from} max={to} onChange={(event) => event.target.value && setFrom(event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="analytics-to">Hasta</label>
            <input className={fieldClass} id="analytics-to" type="date" value={to} min={from} max={today()} onChange={(event) => event.target.value && setTo(event.target.value)} />
          </div>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 self-end text-sm font-medium text-slate-700">
            <input
              className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
              type="checkbox"
              checked={includeTest}
              onChange={(event) => {
                setIncludeTest(event.target.checked)
                if (!event.target.checked && selectedOrganization?.isTest) changeOrganization('')
              }}
            />
            Incluir organizaciones de prueba
          </label>
        </div>
        <p className={hintClass}>
          {reports.adoption ? `${reports.adoption.organizations} organización(es) en el reporte. ` : ''}
          Las celdas con 1 a 4 socios se muestran como «&lt;5».
        </p>
      </Panel>

      {error && <p className={errorAlert}>{error}</p>}

      {adoption && (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Adopción de la app">
          {adoption.rows.map((row) => (
            <KpiCard
              key={`active-${row.window}`}
              label={`Socios activos · ${String(row.window).toLowerCase()}`}
              value={formatCell('activeMembers', row.activeMembers)}
              icon={UsersIcon}
              isLoading={isLoading}
            />
          )).slice(0, 1)}
          {adoption.rows.map((row) => (
            <KpiCard
              key={`app-${row.window}`}
              label={`Activos que usan la app · ${String(row.window).toLowerCase()}`}
              value={formatCell('percentActiveUsingApp', row.percentActiveUsingApp)}
              hint={`${formatCell('activeUsingApp', row.activeUsingApp)} socios activos abrieron la app`}
              icon={Smartphone}
              tone="brand"
              isLoading={isLoading}
            />
          ))}
          <KpiCard
            label="Socios que abrieron la app · 30 días"
            value={formatCell('appUsers', adoption.rows[1]?.appUsers ?? null)}
            icon={Activity}
            isLoading={isLoading}
          />
        </section>
      )}
      {reports.adoption && <ReportTable report="adoption" tableKey="adopcion" table={reports.adoption.tables.adopcion} query={query} icon={Smartphone} />}

      {impact && reports.impact && (
        <section className="space-y-4" aria-label="Métrica principal">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <p><span className="font-semibold">Es una correlación, no una causa.</span> Los socios más constantes también tienden a abrir más la app. Compárala con la línea base de antes del piloto.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Comparison title="Asistencia promedio" unit="días/semana" rows={impact.rows.slice(0, 2)} field="visitsPerWeek" />
            <Comparison title="Renovación" unit="%" rows={impact.rows.slice(0, 2)} field="renewalRate" />
          </div>
          <ReportTable report="impact" tableKey="impacto" table={impact} query={query} icon={LineChart} description="Métrica principal. Usa la app: 2 o más días con apertura en el periodo." />
          <Notes notes={reports.impact.notes.slice(1)} />
        </section>
      )}

      {reports.cohorts && (
        <section className="space-y-2">
          <ReportTable report="cohorts" tableKey="cohortes" table={reports.cohorts.tables.cohortes} query={query} icon={UsersIcon} />
          <Notes notes={reports.cohorts.notes} />
        </section>
      )}

      {reports.baseline && (
        <section className="space-y-4" aria-label="Antes y después del piloto">
          <ReportTable report="baseline" tableKey="medido" table={reports.baseline.tables.medido} query={query} icon={CalendarRange} description="Socios activos, altas, bajas y reactivaciones por mes, reconstruidos con los pagos." />
          <ReportTable
            report="baseline"
            tableKey="capturado"
            table={reports.baseline.tables.capturado}
            query={query}
            icon={NotebookPen}
            description="Capturada a mano por SIRID con los registros del gimnasio: compárala con la tabla medida."
          />
          <div className="flex items-center gap-2"><Badge tone="info">Capturada</Badge><Notes notes={reports.baseline.notes} /></div>
        </section>
      )}

      {features && reports.features && (
        <section className="space-y-4" aria-label="Uso de funciones">
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Las 10 más usadas" icon={BarChart3} className="lg:col-span-2">
              {topFeatures.length === 0 ? <EmptyState icon={BarChart3} title="Sin datos">Todavía no hay eventos para estos filtros.</EmptyState> : (
                <BarChart data={topFeatures} caption="Funciones más usadas" valueLabel="Veces" />
              )}
              <ol className="mt-4 grid gap-1 text-xs text-slate-500 sm:grid-cols-2">
                {topFeatures.map((item) => <li key={item.key}><span className="font-semibold text-ink">{item.label}.</span> {item.name}</li>)}
              </ol>
            </Panel>
            <Panel title="Las menos usadas" icon={AlertTriangle}>
              {leastUsed.length === 0 ? <p className={hintClass}>Sin datos.</p> : (
                <ul className="space-y-2 text-sm">
                  {leastUsed.map((row) => (
                    <li className="flex justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2" key={`${row.type}-${row.detail}`}>
                      <span className="min-w-0 truncate text-slate-700">{FEATURE_LABELS[String(row.type)] ?? row.type}{row.detail ? ` · ${row.detail}` : ''}</span>
                      <span className="tabular font-semibold text-ink">{formatCell('events', row.events)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <ReportTable report="features" tableKey="funciones" table={features} query={query} icon={BarChart3} description="Ranking completo, de más a menos usado. Incluye los entrenamientos descartados." />
        </section>
      )}

      {reports.workouts && (
        <section className="space-y-2">
          <ReportTable report="workouts" tableKey="entrenamientos" table={reports.workouts.tables.entrenamientos} query={query} icon={Dumbbell} />
          <Notes notes={reports.workouts.notes} />
        </section>
      )}

      <BaselineCapture organizations={organizations} onSaved={() => setReloadNumber((value) => value + 1)} />
    </div>
  )
}

export default PlatformAnalytics
