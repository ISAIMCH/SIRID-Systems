import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, FileUp, History, RotateCcw, Search, UserCheck, UserPlus, Users as UsersIcon, UserX } from 'lucide-react'
import { dismissLegacyMember, getLegacyMembers, restoreLegacyMember } from '../services/api'
import type { LegacyCounts, LegacyMember, LegacyView } from '../services/api'
import ClientEnrollmentModal from '../components/ClientEnrollmentModal'
import LegacyImportModal from '../components/LegacyImportModal'
import Badge from '../components/ui/Badge'
import EmptyState from '../components/ui/EmptyState'
import KpiCard from '../components/ui/KpiCard'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Segmented from '../components/ui/Segmented'
import { errorAlert, fieldClass, primaryButton, secondaryButton, tableHeadClass, tdClass, thClass } from '../components/ui/styles'
import { useAuth } from '../store/useAuth'
import { useStaffRoles } from '../utils/access'

const VIEWS: ReadonlyArray<readonly [LegacyView, string]> = [
  ['due', 'Vence pronto'],
  ['pending', 'Pendientes'],
  ['expired', 'Vencidos'],
  ['migrated', 'Migrados'],
  ['dismissed', 'Quitados'],
]

const EMPTY: Record<LegacyView, [string, string]> = {
  due: ['Nadie vence en los próximos 7 días', 'Aquí aparece quién debe renovar pronto: regístralo en GymGo cuando venga.'],
  pending: ['No hay socios por migrar', 'Importa la lista de tu sistema anterior para empezar.'],
  expired: ['No hay socios vencidos', 'Quien no renovó a tiempo aparece aquí, para invitarlo a volver.'],
  migrated: ['Todavía no migras a nadie', 'Al registrar a alguien desde esta lista, pasa aquí.'],
  dismissed: ['No quitaste a nadie', 'Quien ya no vendrá se puede quitar de la lista y regresar después.'],
}

const DAY_MS = 86400000

function dueLabel(member: LegacyMember) {
  const end = new Date(member.expiresAt)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY_MS)
  const date = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(end)
  if (member.status !== 'pending') return { date, badge: null }
  if (days < 0) return { date, badge: <Badge tone="danger">Venció hace {-days} {-days === 1 ? 'día' : 'días'}</Badge> }
  if (days === 0) return { date, badge: <Badge tone="warning">Vence hoy</Badge> }
  if (days <= 7) return { date, badge: <Badge tone="warning">En {days} {days === 1 ? 'día' : 'días'}</Badge> }
  return { date, badge: null }
}

// F4 4.1: the previous system's members, registered in GymGo one by one as their old membership ends.
function Migration() {
  const { isAllGyms, activeGymId } = useAuth()
  const roles = useStaffRoles()
  const isAdmin = roles.has('Admin')
  const [view, setView] = useState<LegacyView>('due')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<LegacyMember[]>([])
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [counts, setCounts] = useState<LegacyCounts | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [registering, setRegistering] = useState<LegacyMember | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const result = await getLegacyMembers(view, search, page)
      setItems(result.items)
      setTotal(result.total)
      setPageSize(result.pageSize)
      setCounts(result.counts)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'No se pudo cargar la lista.')
    } finally {
      setIsLoading(false)
    }
  }, [view, search, page])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, search ? 300 : 0)
    return () => window.clearTimeout(timer)
  }, [load, search, activeGymId])

  async function changeStatus(member: LegacyMember, action: 'dismiss' | 'restore') {
    if (action === 'dismiss' && !window.confirm(`¿Quitar a ${member.name} de la lista? Podrás regresarlo desde «Quitados».`)) return
    setBusyId(member.id)
    setError(null)
    try {
      await (action === 'dismiss' ? dismissLegacyMember(member.id) : restoreLegacyMember(member.id))
      await load()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'No se pudo completar la acción.')
    } finally {
      setBusyId(null)
    }
  }

  const migratedShare = counts && counts.total - counts.dismissed > 0 ? Math.round((counts.migrated / (counts.total - counts.dismissed)) * 100) : 0
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const showGym = isAllGyms

  function renderTable() {
    if (!items.length) {
      const [title, body] = search ? ['Sin resultados', 'Prueba con otro nombre, teléfono o correo.'] : EMPTY[view]
      return <EmptyState icon={view === 'migrated' ? UserCheck : UsersIcon} title={title}>{body}</EmptyState>
    }
    return (
      <div className="-mx-5 overflow-x-auto sm:-mx-6">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className={tableHeadClass}>
            <tr>
              <th className={thClass}>Socio</th>
              <th className={thClass}>Contacto</th>
              <th className={thClass}>Plan anterior</th>
              <th className={thClass}>Vence</th>
              {showGym && <th className={thClass}>Sucursal</th>}
              <th className={`${thClass} text-right`}><span className="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((member) => {
              const due = dueLabel(member)
              const fullName = [member.name, member.lastName].filter(Boolean).join(' ')
              return (
                <tr key={member.id} className="align-top">
                  <td className={tdClass}>
                    <p className="font-semibold text-ink">{fullName}</p>
                    {member.notes && <p className="mt-0.5 max-w-xs truncate text-xs text-slate-500" title={member.notes}>{member.notes}</p>}
                  </td>
                  <td className={`${tdClass} text-slate-600`}>
                    {member.phone && <p className="tabular">{member.phone}</p>}
                    {member.email && <p className="max-w-[14rem] truncate text-xs text-slate-500">{member.email}</p>}
                  </td>
                  <td className={`${tdClass} text-slate-600`}>{member.planName || '—'}</td>
                  <td className={tdClass}>
                    <p className="text-slate-700">{due.date}</p>
                    {due.badge && <div className="mt-1">{due.badge}</div>}
                  </td>
                  {showGym && <td className={`${tdClass} text-slate-600`}>{member.gymName}</td>}
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      {member.status === 'pending' && (
                        <>
                          <button className={secondaryButton} type="button" disabled={busyId === member.id} onClick={() => void changeStatus(member, 'dismiss')} title="Ya no vendrá">
                            <UserX size={16} aria-hidden /> <span className="hidden xl:inline">Quitar</span>
                          </button>
                          <button className={primaryButton} type="button" onClick={() => setRegistering(member)}>
                            <UserPlus size={16} aria-hidden /> Registrar
                          </button>
                        </>
                      )}
                      {member.status === 'dismissed' && (
                        <button className={secondaryButton} type="button" disabled={busyId === member.id} onClick={() => void changeStatus(member, 'restore')}>
                          <RotateCcw size={16} aria-hidden /> Regresar
                        </button>
                      )}
                      {member.status === 'migrated' && <Badge tone="success" icon={UserCheck}>En GymGo</Badge>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <section className="min-h-screen bg-canvas px-4 py-8 sm:px-8 sm:py-10">
      <PageHeader
        eyebrow="Operación"
        title="Por migrar"
        description="Los socios de tu sistema anterior. Regístralos en GymGo cuando vengan a renovar; mientras su membresía anterior siga vigente, entran como siempre."
        actions={isAdmin && (
          <button className={primaryButton} type="button" onClick={() => setImporting(true)}>
            <FileUp size={18} aria-hidden /> Importar socios
          </button>
        )}
      />

      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiCard label="Por migrar" value={counts?.pending ?? 0} icon={UsersIcon} isLoading={!counts && isLoading} hint="Aún sin registrar" />
        <KpiCard
          label="Vence esta semana"
          value={counts?.due ?? 0}
          icon={CalendarClock}
          tone={(counts?.due ?? 0) > 0 ? 'warning' : 'default'}
          isLoading={!counts && isLoading}
          hint="Regístralos al renovar"
        />
        <KpiCard label="Vencidos" value={counts?.expired ?? 0} icon={History} isLoading={!counts && isLoading} hint="Invítalos a volver" />
        <KpiCard label="Migrados" value={`${migratedShare}%`} icon={UserCheck} tone="brand" isLoading={!counts && isLoading} hint={`${counts?.migrated ?? 0} de ${(counts?.total ?? 0) - (counts?.dismissed ?? 0)}`} />
      </div>

      <Panel
        className="mt-6"
        title={VIEWS.find(([value]) => value === view)?.[1] ?? ''}
        icon={UsersIcon}
        description={isLoading ? undefined : `${total} ${total === 1 ? 'persona' : 'personas'}`}
        actions={(
          <div className="-mx-1 max-w-full overflow-x-auto px-1">
            <Segmented label="Vista" value={view} options={VIEWS} onChange={(value) => { setView(value); setPage(1) }} />
          </div>
        )}
      >
        {error && <p className={`${errorAlert} mb-4`} role="alert">{error}</p>}
        <label className="relative mb-4 block sm:w-80">
          <span className="sr-only">Buscar socios por migrar</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} aria-hidden />
          <input className={`${fieldClass} pl-10`} type="search" placeholder="Buscar por nombre, teléfono o correo" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} />
        </label>

        {isLoading && !items.length ? (
          <div className="space-y-3" aria-label="Cargando" aria-busy="true">
            {Array.from({ length: 5 }).map((_, index) => <div className="skeleton h-14 w-full" key={index} />)}
          </div>
        ) : renderTable()}

        {pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm text-slate-600">
            <button className={secondaryButton} type="button" disabled={page <= 1 || isLoading} onClick={() => setPage(page - 1)}>Anterior</button>
            <span className="tabular">Página {page} de {pages}</span>
            <button className={secondaryButton} type="button" disabled={page >= pages || isLoading} onClick={() => setPage(page + 1)}>Siguiente</button>
          </div>
        )}
      </Panel>

      {importing && <LegacyImportModal onImported={() => { setView('pending'); setPage(1); void load() }} onClose={() => setImporting(false)} />}

      {registering && (
        <ClientEnrollmentModal
          prefill={{
            name: registering.name,
            lastName: registering.lastName,
            email: registering.email,
            phone: registering.phone,
            gymId: registering.gymId,
            observations: [registering.planName && `Plan anterior: ${registering.planName}`, registering.notes].filter(Boolean).join('. '),
          }}
          legacyMemberId={registering.id}
          onEnrolled={() => { void load() }}
          onClose={() => { setRegistering(null); void load() }}
        />
      )}
    </section>
  )
}

export default Migration
