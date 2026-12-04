import { useState } from 'react'
import { Boxes, CreditCard, Download, History, ShieldCheck, ShoppingBag, Users as UsersIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import { downloadExport } from '../services/api'
import type { ExportDataset } from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import { errorAlert, fieldClass, hintClass, labelClass, primaryButton, successAlert } from '../components/ui/styles'
import { useAuth } from '../store/useAuth'

interface ExportCard {
  dataset: ExportDataset
  title: string
  description: string
  icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
  dated: boolean
}

const CARDS: ExportCard[] = [
  { dataset: 'socios', title: 'Socios y membresías', description: 'Contacto, sucursal, estado de la cuenta, coach, plan, estado de la membresía y fechas.', icon: UsersIcon, dated: false },
  { dataset: 'pagos', title: 'Pagos de membresías', description: 'Cada cobro con referencia, socio, plan, descuento, monto, método, estado y quién cobró.', icon: CreditCard, dated: true },
  { dataset: 'ventas', title: 'Ventas de la tienda', description: 'Una fila por producto vendido: cantidad, precio, importe, costo, método y estado del pedido.', icon: ShoppingBag, dated: true },
  { dataset: 'inventario', title: 'Inventario actual', description: 'Existencia por sucursal, mínimo, productos por surtir, precio, costo y valor a costo.', icon: Boxes, dated: false },
  { dataset: 'movimientos', title: 'Movimientos de inventario', description: 'Entradas, ventas y ajustes con cantidades antes y después, motivo y quién lo registró.', icon: History, dated: true },
]

const pad = (value: number) => String(value).padStart(2, '0')
const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

function startOfMonth() {
  const today = new Date()
  return isoDay(new Date(today.getFullYear(), today.getMonth(), 1))
}

// F4 4.2: the gym's data as CSV files that open in Excel. Owner and managers only (bulk personal data).
function Exports() {
  const { isAllGyms, organizationGyms, activeGymId } = useAuth()
  const [from, setFrom] = useState(startOfMonth)
  const [to, setTo] = useState(() => isoDay(new Date()))
  const [busy, setBusy] = useState<ExportDataset | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const scope = isAllGyms ? 'todas tus sucursales' : organizationGyms.find((gym) => gym.id === activeGymId)?.name ?? 'la sucursal seleccionada'

  async function run(card: ExportCard) {
    setMessage(null)
    if (card.dated && from && to && from > to) {
      setMessage({ tone: 'error', text: 'La fecha inicial debe ser anterior o igual a la final.' })
      return
    }
    setBusy(card.dataset)
    try {
      const result = await downloadExport(card.dataset, card.dated ? { from, to } : {})
      const rows = `${result.rows} ${result.rows === 1 ? 'fila' : 'filas'}`
      setMessage({
        tone: 'ok',
        text: result.truncated
          ? `Se descargó ${result.filename} con ${rows}, el máximo por archivo. Usa un rango de fechas más corto para ver el resto.`
          : `Se descargó ${result.filename} con ${rows}.`,
      })
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'No se pudo exportar.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="min-h-screen bg-canvas px-4 py-8 sm:px-8 sm:py-10">
      <PageHeader
        eyebrow="Cuenta"
        title="Exportar datos"
        description={`Descarga la información de ${scope} en archivos que abren en Excel. Para otra sucursal, cámbiala arriba a la izquierda.`}
      />

      <Panel className="mt-6" title="Periodo" icon={History} description="Aplica a pagos, ventas y movimientos de inventario.">
        <div className="grid gap-4 sm:max-w-md sm:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor="export-from">Desde</label>
            <input className={fieldClass} id="export-from" type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="export-to">Hasta</label>
            <input className={fieldClass} id="export-to" type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
        <p className={hintClass}>Deja una fecha vacía para no limitar ese lado del periodo.</p>
      </Panel>

      {message && <p className={`${message.tone === 'ok' ? successAlert : errorAlert} mt-6`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((card) => {
          const Icon = card.icon
          return (
            <article className="flex flex-col rounded-card border border-slate-200/80 bg-white p-5 shadow-card" key={card.dataset}>
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-700"><Icon size={18} aria-hidden /></span>
                <h2 className="font-semibold text-ink">{card.title}</h2>
              </div>
              <p className="mt-3 flex-1 text-sm text-slate-500">{card.description}</p>
              <p className="mt-3 text-xs font-medium text-slate-400">{card.dated ? 'Del periodo elegido' : 'Estado al día de hoy'}</p>
              <button className={`${primaryButton} mt-4`} type="button" disabled={busy !== null} onClick={() => void run(card)}>
                <Download size={16} aria-hidden /> {busy === card.dataset ? 'Preparando…' : 'Descargar CSV'}
              </button>
            </article>
          )
        })}
      </div>

      <p className="mt-6 flex items-start gap-2 text-xs text-slate-500">
        <ShieldCheck className="mt-0.5 shrink-0" size={14} aria-hidden />
        Estos archivos contienen datos personales de tus socios. Guárdalos en un lugar seguro y no los compartas.
      </p>
    </section>
  )
}

export default Exports
