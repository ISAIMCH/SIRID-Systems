import { useRef, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react'
import { importLegacyMembers } from '../services/api'
import type { LegacyImportResult, LegacyImportRow } from '../services/api'
import { useAuth } from '../store/useAuth'
import { downloadCsv, downloadTemplate, readTable, toImportRows } from '../utils/memberSheet'
import GymSelect from './GymSelect'
import Modal from './ui/Modal'
import { errorAlert, hintClass, labelClass, primaryButton, secondaryButton, successAlert, tableHeadClass, tdClass, thClass } from './ui/styles'

interface LegacyImportModalProps {
  onImported: () => void
  onClose: () => void
}

type Step = { kind: 'pick' } | { kind: 'preview'; file: string; rows: LegacyImportRow[]; result: LegacyImportResult; ignored: string[] } | { kind: 'done'; rows: LegacyImportRow[]; result: LegacyImportResult }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

// F4 4.1: upload the previous system's member list, check it, then import. Nothing is saved until «Importar».
function LegacyImportModal({ onImported, onClose }: LegacyImportModalProps) {
  const { isAllGyms } = useAuth()
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [gymId, setGymId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function handleFile(file: File | undefined) {
    if (!file) return
    setError(null)
    if (isAllGyms && !gymId) {
      setError('Elige primero la sucursal para quienes no tengan una en el archivo.')
      if (input.current) input.current.value = ''
      return
    }
    setBusy(true)
    try {
      const sheet = toImportRows(await readTable(file))
      if (sheet.missing.length) {
        throw new Error(`Al archivo le falta la columna ${sheet.missing.map((column) => `«${column}»`).join(' y ')}. Usa la plantilla o renombra los encabezados.`)
      }
      if (!sheet.rows.length) throw new Error('El archivo no tiene socios debajo de los encabezados.')
      if (sheet.rows.length > 2000) throw new Error(`El archivo tiene ${sheet.rows.length} filas; importa como máximo 2000 a la vez (divídelo en varios archivos).`)
      const result = await importLegacyMembers(sheet.rows, true, gymId || undefined)
      setStep({ kind: 'preview', file: file.name, rows: sheet.rows, result, ignored: sheet.ignored })
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : 'No se pudo leer el archivo.')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  async function confirmImport(rows: LegacyImportRow[]) {
    setError(null)
    setBusy(true)
    try {
      const result = await importLegacyMembers(rows, false, gymId || undefined)
      setStep({ kind: 'done', rows, result })
      onImported()
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'No se pudo importar.')
    } finally {
      setBusy(false)
    }
  }

  // The rejected rows with their reasons, to fix them in Excel and upload them again.
  function downloadRejected(rows: LegacyImportRow[], result: LegacyImportResult) {
    const byLine = new Map(rows.map((row) => [row.line, row]))
    downloadCsv('socios-rechazados.csv', [
      ['fila', 'motivo', 'nombre', 'apellidos', 'telefono', 'correo', 'plan', 'vence', 'sucursal', 'notas'],
      ...result.rejected.map(({ line, errors }) => {
        const row = byLine.get(line)
        return [line, errors.join(' '), row?.name ?? '', row?.lastName ?? '', row?.phone ?? '', row?.email ?? '', row?.planName ?? '', row?.expiresAt ?? '', row?.gym ?? '', row?.notes ?? '']
      }),
    ])
  }

  function rejectedTable(result: LegacyImportResult) {
    if (!result.rejected.length) return null
    return (
      <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className={`${tableHeadClass} sticky top-0 bg-white`}>
            <tr><th className={thClass}>Fila</th><th className={thClass}>Motivo</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {result.rejected.slice(0, 200).map((row) => (
              <tr key={row.line}>
                <td className={`${tdClass} w-16 font-mono text-slate-500`}>{row.line}</td>
                <td className={`${tdClass} text-slate-700`}>{row.errors.join(' ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  function summaryTiles(result: LegacyImportResult) {
    const tiles = [
      ['Filas', result.summary.total, 'text-ink'],
      ['Se importan', result.summary.valid, 'text-emerald-700'],
      ['Rechazadas', result.summary.rejected, result.summary.rejected ? 'text-red-600' : 'text-ink'],
      ['Ya vencidas', result.summary.expired, 'text-amber-700'],
    ] as const
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, value, tone]) => (
          <div className="rounded-xl border border-slate-200 px-4 py-3" key={label}>
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className={`mt-1 font-display text-2xl font-bold tabular ${tone}`}>{value}</p>
          </div>
        ))}
      </div>
    )
  }

  return (
    <Modal eyebrow="Migración" title={step.kind === 'done' ? 'Importación lista' : 'Importar socios'} onClose={() => { if (!busy) onClose() }} size="xl">
      {step.kind === 'pick' && (
        <div className="space-y-5">
          <p className="-mt-1 text-sm text-slate-500">
            Sube la lista de socios de tu sistema anterior. No se crean cuentas ni se manda ningún correo: quedan en
            «Por migrar» y los registras en GymGo cuando vengan a renovar.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>Descarga la plantilla y llénala (o usa tu archivo si tiene encabezados parecidos).</li>
            <li>Obligatorios: <strong>nombre</strong>, <strong>vence</strong> y el <strong>teléfono o el correo</strong>.</li>
            <li>Fechas como 20/12/2026. Si tienes varias sucursales, escribe su nombre en «sucursal».</li>
          </ol>
          <GymSelect id="import-gym" label="Sucursal para quien no tenga una en el archivo" value={gymId} onChange={setGymId} />
          <div className="rounded-xl border border-dashed border-slate-300 px-5 py-8 text-center">
            <FileSpreadsheet className="mx-auto text-slate-400" size={28} aria-hidden />
            <label className={`${labelClass} mt-3`} htmlFor="import-file">Archivo .xlsx o .csv</label>
            <input
              ref={input}
              className="mx-auto block text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
              id="import-file"
              type="file"
              accept=".xlsx,.csv,text/csv"
              disabled={busy}
              onChange={(event) => void handleFile(event.target.files?.[0])}
            />
            {busy && <p className={hintClass}>Revisando el archivo…</p>}
          </div>
          {error && <p className={errorAlert} role="alert">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <button className={secondaryButton} type="button" onClick={downloadTemplate}>
              <Download size={16} aria-hidden /> Descargar plantilla
            </button>
            <button className={secondaryButton} type="button" onClick={onClose}>Cancelar</button>
          </div>
        </div>
      )}

      {step.kind === 'preview' && (
        <div className="space-y-5">
          <p className="-mt-1 text-sm text-slate-500">
            Revisamos <strong>{step.file}</strong>. Todavía no se guardó nada.
          </p>
          {summaryTiles(step.result)}
          {step.ignored.length > 0 && (
            <p className={hintClass}>Columnas que no se usan: {step.ignored.join(', ')}.</p>
          )}
          {step.result.rejected.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-ink">{plural(step.result.rejected.length, 'fila no se importará', 'filas no se importarán')}</p>
                <button className={secondaryButton} type="button" onClick={() => downloadRejected(step.rows, step.result)}>
                  <Download size={16} aria-hidden /> Descargar para corregir
                </button>
              </div>
              {rejectedTable(step.result)}
            </div>
          )}
          {error && <p className={errorAlert} role="alert">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button className={secondaryButton} type="button" disabled={busy} onClick={() => { setError(null); setStep({ kind: 'pick' }) }}>Elegir otro archivo</button>
            <button className={primaryButton} type="button" disabled={busy || step.result.summary.valid === 0} onClick={() => void confirmImport(step.rows)}>
              <Upload size={16} aria-hidden /> {busy ? 'Importando…' : `Importar ${plural(step.result.summary.valid, 'socio', 'socios')}`}
            </button>
          </div>
        </div>
      )}

      {step.kind === 'done' && (
        <div className="space-y-5">
          <p className={successAlert}>
            <CheckCircle2 className="mr-1.5 inline" size={16} aria-hidden />
            Se agregaron {plural(step.result.summary.valid, 'socio', 'socios')} a «Por migrar».
            {step.result.summary.expired > 0 && ` ${plural(step.result.summary.expired, 'ya venció', 'ya vencieron')}: búscalos en «Vencidos» para invitarlos a volver.`}
          </p>
          {summaryTiles(step.result)}
          {step.result.rejected.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-ink">{plural(step.result.rejected.length, 'fila rechazada', 'filas rechazadas')}</p>
                <button className={secondaryButton} type="button" onClick={() => downloadRejected(step.rows, step.result)}>
                  <Download size={16} aria-hidden /> Descargar rechazadas
                </button>
              </div>
              {rejectedTable(step.result)}
            </div>
          )}
          <div className="flex justify-end">
            <button className={primaryButton} type="button" onClick={onClose}>Listo</button>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default LegacyImportModal
