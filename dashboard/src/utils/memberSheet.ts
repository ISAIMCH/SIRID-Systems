import type { LegacyImportRow } from '../services/api'

// Reads the member list of a gym's previous system (CSV or Excel) into the rows the API validates (F4 4.1).

type Cell = string | number | boolean | Date | null | undefined

export const TEMPLATE_COLUMNS = ['nombre', 'apellidos', 'telefono', 'correo', 'plan', 'vence', 'sucursal', 'notas'] as const
type Column = (typeof TEMPLATE_COLUMNS)[number]

// Header names people usually write, after lowercasing and removing accents and symbols.
const HEADER_ALIASES: Record<string, Column> = {
  nombre: 'nombre', nombres: 'nombre', name: 'nombre', socio: 'nombre', cliente: 'nombre',
  apellidos: 'apellidos', apellido: 'apellidos', lastname: 'apellidos',
  telefono: 'telefono', tel: 'telefono', celular: 'telefono', cel: 'telefono', movil: 'telefono', whatsapp: 'telefono', phone: 'telefono',
  correo: 'correo', correoelectronico: 'correo', email: 'correo', mail: 'correo',
  plan: 'plan', membresia: 'plan', paquete: 'plan',
  vence: 'vence', vencimiento: 'vence', fechadevencimiento: 'vence', fechavencimiento: 'vence', vigencia: 'vence', vigentehasta: 'vence', fechafin: 'vence',
  sucursal: 'sucursal', gimnasio: 'sucursal', sede: 'sucursal',
  notas: 'notas', nota: 'notas', observaciones: 'notas', comentarios: 'notas',
}

const headerKey = (value: Cell) => String(value ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '')

const pad = (value: number) => String(value).padStart(2, '0')

// Dates from Excel arrive as Date; from CSV as text in the Mexican order (day/month/year) or ISO.
export function toIsoDate(value: Cell): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Excel dates have no time zone: read them as UTC so 20/12 doesn't become 19/12.
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
  }
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    // An Excel serial day number the reader left as a number (days since 1899-12-30).
    return toIsoDate(new Date(Date.UTC(1899, 11, 30) + value * 86400000))
  }
  const text = String(value ?? '').trim()
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (match) return valid(Number(match[1]), Number(match[2]), Number(match[3]))
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/)
  if (match) {
    const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3])
    return valid(year, Number(match[2]), Number(match[1]))
  }
  return ''
}

function valid(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return ''
  return `${year}-${pad(month)}-${pad(day)}`
}

// A small CSV reader: quoted fields, "" inside quotes, and the separator Excel used (comma, semicolon or tab).
export function parseCsv(text: string): string[][] {
  const content = text.replace(/^﻿/, '')
  const firstLine = content.slice(0, content.search(/\r?\n|$/))
  const separator = [';', '\t', ','].reduce((best, candidate) => (firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index]
    if (quoted) {
      if (char === '"' && content[index + 1] === '"') { field += '"'; index += 1 }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"' && field === '') {
      quoted = true
    } else if (char === separator) {
      row.push(field); field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && content[index + 1] === '\n') index += 1
      row.push(field); rows.push(row); row = []; field = ''
    } else {
      field += char
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

export async function readTable(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser')
    return readSheet(file)
  }
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const buffer = await file.arrayBuffer()
    // Excel on Windows saves CSV in Windows-1252 unless told otherwise; a bad UTF-8 read shows as "�".
    let text = new TextDecoder('utf-8').decode(buffer)
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buffer)
    return parseCsv(text)
  }
  throw new Error('Sube un archivo .xlsx o .csv. Si es .xls, ábrelo en Excel y guárdalo como .xlsx.')
}

export interface SheetRows {
  rows: LegacyImportRow[]
  // Columns of the template the file doesn't have; nombre and vence are required.
  missing: Column[]
  // Headers that didn't match any column (ignored).
  ignored: string[]
}

const cellText = (value: Cell) => (value instanceof Date ? toIsoDate(value) : String(value ?? '').trim())

export function toImportRows(table: Cell[][]): SheetRows {
  const headerIndex = table.findIndex((row) => row.some((cell) => HEADER_ALIASES[headerKey(cell)]))
  if (headerIndex < 0) return { rows: [], missing: ['nombre', 'vence'], ignored: [] }
  const columns = new Map<Column, number>()
  const ignored: string[] = []
  table[headerIndex].forEach((cell, index) => {
    const column = HEADER_ALIASES[headerKey(cell)]
    if (column && !columns.has(column)) columns.set(column, index)
    else if (String(cell ?? '').trim()) ignored.push(String(cell).trim())
  })
  const get = (row: Cell[], column: Column) => {
    const index = columns.get(column)
    return index === undefined ? undefined : row[index]
  }

  const rows: LegacyImportRow[] = []
  table.slice(headerIndex + 1).forEach((row, offset) => {
    if (row.every((cell) => cellText(cell) === '')) return
    const text = (column: Column) => cellText(get(row, column)) || undefined
    rows.push({
      line: headerIndex + offset + 2,
      name: text('nombre') ?? '',
      lastName: text('apellidos'),
      phone: text('telefono'),
      email: text('correo'),
      planName: text('plan'),
      expiresAt: toIsoDate(get(row, 'vence')),
      gym: text('sucursal'),
      notes: text('notas'),
    })
  })
  const missing = (['nombre', 'vence'] as const).filter((column) => !columns.has(column))
  return { rows, missing, ignored }
}

function csvCell(value: string | number) {
  const text = String(value)
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// Downloads a CSV that Excel opens with accents intact (UTF-8 with BOM).
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const blob = new Blob(['﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function downloadTemplate() {
  downloadCsv('plantilla-socios-gymgo.csv', [
    [...TEMPLATE_COLUMNS],
    ['Ana', 'López García', '771 123 4567', 'ana@correo.com', 'Mensual', '20/12/2026', '', ''],
    ['Carlos', 'Ruiz', '7719876543', '', 'Anual', '15/03/2027', '', 'Paga en efectivo'],
  ])
}
