import type { AssignableRole, Equipment, EquipmentStatus, GymRole, User, UserRole } from '../types'
import { ALL_GYMS, getActiveGymId } from './activeGym'

export const API_BASE_URL = import.meta.env.VITE_GYMGO_API_URL

if (!API_BASE_URL) {
  throw new Error('VITE_GYMGO_API_URL no está configurada.')
}

export interface LoginCredentials {
  email: string
  password: string
}

export interface AuthUser {
  id: string
  email: string
  name?: string
  nombre?: string
  apellidos?: string
  role?: UserRole
  isPlatformAdmin?: boolean
}

export interface SessionGym {
  id: string
  name: string
  organization: { id: string; name: string }
  roles: string[]
}

export type OrganizationStatus = 'pending' | 'active' | 'rejected' | 'suspended'

// An organization that is not active yet (or anymore); the API sends it on 403 organization_* and in the session.
export interface OrganizationNotice {
  id: string
  name: string
  status: OrganizationStatus
  reason: string | null
}

// Every gym the user works in, plus the one the API uses when no gym is selected.
export interface SessionResponse {
  user: AuthUser
  organization: { id: string; name: string } | null
  gyms: SessionGym[]
  defaultGymId: string | null
  // Organizations the user owns that SIRID has not approved, or rejected or suspended.
  organizationApplications?: OrganizationNotice[]
  // The GymGo plan; only the organization's owner gets it. billingOnly: the plan lapsed, only billing opens.
  subscription?: (OrganizationSubscription & { billingOnly: boolean }) | null
}

export interface LoginResponse extends SessionResponse {
  token: string
}

// The API sends { error }; msg and message are kept for older responses.
interface ApiErrorPayload {
  error?: string
  msg?: string
  message?: string
}

export class ApiError extends Error {
  response: { data: unknown }
  status: number

  constructor(message: string, data: unknown, status: number) {
    super(message)
    this.name = 'ApiError'
    this.response = { data }
    this.status = status
  }
}

export function clearStoredSession() {
  localStorage.removeItem('token')
  localStorage.removeItem('userName')
  localStorage.removeItem('userData')
  localStorage.removeItem('session')
  localStorage.removeItem('activeGymId')
}

// Requests carry the selected gym unless withGym is false.
// A 401 ends the session unless sessionOn401 is 'keep', for endpoints whose 401 is about what was sent, not about the user.
export async function apiClient<T>(
  endpoint: string,
  options: RequestInit = {},
  { withGym = true, sessionOn401 = 'clear' }: { withGym?: boolean; sessionOn401?: 'clear' | 'keep' } = {},
): Promise<T> {
  const token = localStorage.getItem('token')
  const headers = new Headers(options.headers)
  const activeGymId = getActiveGymId()
  if (withGym && activeGymId && activeGymId !== ALL_GYMS) {
    headers.set('X-Gym-Id', activeGymId)
  }

  const isFormDataBody = typeof FormData !== 'undefined' && options.body instanceof FormData
  if (isFormDataBody) {
    headers.delete('Content-Type')
  } else if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  })
  const data = (await response.json().catch(() => ({}))) as T & ApiErrorPayload

  if (!response.ok) {
    if (response.status === 401 && sessionOn401 === 'clear') clearStoredSession()
    announcePlanError(response.status, data)
    throw new ApiError(data.error || data.msg || data.message || 'No se pudo completar la solicitud.', data, response.status)
  }

  return data
}

export function login(credentials: LoginCredentials) {
  return apiClient<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  }, { withGym: false })
}

// Accounts that signed up on their own confirm their email with a 6-digit code before getting a session.
// Returns the email to confirm when the error says so, otherwise null.
export function emailNotVerified(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 403) return null
  const data = error.response.data as { code?: string; email?: string }
  return data.code === 'email_not_verified' ? data.email ?? '' : null
}

export function verifyEmail(email: string, code: string) {
  return apiClient<LoginResponse>('/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  }, { withGym: false, sessionOn401: 'keep' })
}

export function resendVerificationCode(email: string) {
  return apiClient<{ sent: boolean }>('/auth/verify-email/resend', {
    method: 'POST',
    body: JSON.stringify({ email }),
  }, { withGym: false, sessionOn401: 'keep' })
}

// "¿Olvidaste tu contraseña?": the API answers the same whether or not the account exists.
export function requestPasswordReset(email: string) {
  return apiClient<{ sent: boolean }>('/auth/password-reset', {
    method: 'POST',
    body: JSON.stringify({ email }),
  }, { withGym: false, sessionOn401: 'keep' })
}

// The emailed code and a new password: closes every other session and answers with a new one.
export function resetPassword(email: string, code: string, password: string) {
  return apiClient<LoginResponse>('/auth/password-reset/confirm', {
    method: 'POST',
    body: JSON.stringify({ email, code, password }),
  }, { withGym: false, sessionOn401: 'keep' })
}

// The organization an API error says is blocked (403 with code organization_*), or null.
export function blockedOrganization(error: unknown): OrganizationNotice | null {
  if (!(error instanceof ApiError) || error.status !== 403) return null
  const data = error.response.data as { code?: string; organization?: OrganizationNotice }
  return data.code?.startsWith('organization_') && data.organization ? data.organization : null
}

export interface OwnerSignupPayload {
  name: string
  lastName?: string
  email: string
  password: string
  phone: string
  organizationName: string
  legalName?: string
  rfc?: string
  gymName: string
  gymAddress?: string
}

export function signupOwner(payload: OwnerSignupPayload) {
  return apiClient<{ organization: { id: string; name: string; status: OrganizationStatus }; existingAccount: boolean; message: string; verificationRequired?: boolean; email?: string }>(
    '/organizations/signup',
    { method: 'POST', body: JSON.stringify(payload) },
    { withGym: false, sessionOn401: 'keep' },
  )
}

export function getCurrentSession() {
  return apiClient<SessionResponse>('/auth/me', {}, { withGym: false })
}

export async function getUsers<T = AuthUser[]>(params?: { role?: string }) {
  const query = params?.role ? `?role=${encodeURIComponent(params.role)}` : ''
  const response = await apiClient<any>(`/auth/users${query}`)
  const responseData = response?.data ?? response
  const users = Array.isArray(responseData)
    ? responseData
    : (responseData?.data || responseData?.users || [])
  return (Array.isArray(users) ? users : []) as T
}

export interface UserPayload {
  name: string
  lastName: string
  email: string
  password?: string
  // Replaces the user's roles in the selected gym (`gymId` in the all-gyms view).
  roles?: AssignableRole[]
  phone?: string
  address?: string
  isActive?: boolean
  goal?: string
  experienceLevel?: string
  availableTrainingDays?: number[]
  assignedCoach?: string
  planId?: string
  observations?: string
  gymId?: string
}

export function createUser(userData: UserPayload) {
  return apiClient('/auth/users', {
    method: 'POST',
    body: JSON.stringify(userData),
  })
}

// The plain code comes back once; the API keeps only its hash.
export interface ActivationCode {
  code: string
  expiresAt: string
}

export interface ClientEnrollmentPayload {
  name: string
  lastName?: string
  email: string
  phone: string
  gymId?: string
  // Optional training profile. Goal, level and days only fill new accounts; an existing account keeps its own.
  goal?: string
  experienceLevel?: string
  availableTrainingDays?: number[]
  assignedCoach?: string
  observations?: string
  // The «por migrar» entry this enrollment comes from: the API marks it as migrated.
  legacyMemberId?: string
}

// A request to add, as a client, an account another gym registered. The gym sees only the email it typed.
export interface ClientLinkRequest {
  id: string
  email: string
  gym: { id: string; name?: string }
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired'
  expiresAt: string
}

// A new account brings an activation code. An email that already has a GymGo account from another gym brings a
// link request instead: nothing is linked (and no data is shown) until its holder agrees.
export interface ClientEnrollmentResult {
  user: User
  linkedExisting: boolean
  alreadyClient?: boolean
  activation: ActivationCode | null
  linkRequest?: ClientLinkRequest
  alreadyPending?: boolean
  emailSent?: boolean
}

// Reception registers a client who has no app yet, so a membership can be charged right away.
export function enrollClient(payload: ClientEnrollmentPayload) {
  return apiClient<ClientEnrollmentResult>('/auth/clients', { method: 'POST', body: JSON.stringify(payload) })
}

// The person read to reception the 6-digit code we emailed them: that is their consent.
export function confirmClientLink(requestId: string, code: string) {
  return apiClient<ClientEnrollmentResult>(`/auth/clients/link-requests/${requestId}/confirm`, { method: 'POST', body: JSON.stringify({ code }) })
}

export function resendClientLinkCode(requestId: string) {
  return apiClient<{ linkRequest: ClientLinkRequest; emailSent: boolean }>(`/auth/clients/link-requests/${requestId}/resend`, { method: 'POST' })
}

export function cancelClientLink(requestId: string) {
  return apiClient<void>(`/auth/clients/link-requests/${requestId}/cancel`, { method: 'POST' })
}

// Only while the account is not activated, and only by the gym that opened it; the previous code stops working.
export function regenerateActivationCode(userId: string) {
  return apiClient<{ activation: ActivationCode }>(`/auth/clients/${userId}/activation-code`, { method: 'POST' })
}

export function updateUser(id: string, userData: UserPayload) {
  return apiClient(`/auth/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(userData),
  })
}

export function getPlans<T = unknown[]>() {
  return apiClient<T>('/plans')
}

export function createPlan(planData: any) {
  return apiClient('/plans', {
    method: 'POST',
    body: JSON.stringify(planData),
  })
}

export function updatePlan(id: string, planData: any) {
  return apiClient(`/plans/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(planData),
  })
}

export function deletePlan(id: string) {
  return apiClient(`/plans/${id}`, {
    method: 'DELETE',
  })
}

export interface RoutineRelation {
  id?: string
  _id?: string
  name?: string
  nombre?: string
  firstName?: string
  lastName?: string
  email?: string
}

// Shapes of the API's routine schema (api/src/controllers/routine.controller.js).
export interface RoutineExercise {
  _id?: string
  name: string
  muscleGroup: string
  equipment?: string
  // Inventory equipment; populated with its name and type on some reads.
  equipmentId?: string | { _id: string; name?: string; type?: string } | null
  catalogExerciseId?: string
  videoUrl?: string
  bodyweight?: boolean
  metricType?: 'strength' | 'cardio'
  reps?: string
  suggestedWeight?: number
  targetDurationMinutes?: number
  targetDistanceKm?: number
  targetLevel?: number
  order: number
}

export interface RoutineBlock {
  _id?: string
  // 0 = Monday ... 6 = Sunday.
  day: number
  blockType: 'single' | 'superset' | 'circuit'
  sets: number
  restSeconds: number
  order: number
  exercises: RoutineExercise[]
}

export type RoutineLevel = 'principiante' | 'intermedio' | 'avanzado'

export interface RoutineDefinition {
  title: string
  goal?: string
  description?: string
  level: RoutineLevel
  durationWeeks: number
  daysPerWeek: number
  scheduleDays: number[]
  blocks: RoutineBlock[]
}

export interface RoutineTemplate extends RoutineDefinition {
  id?: string
  _id?: string
}

export interface Routine extends RoutineDefinition {
  id?: string
  _id?: string
  assignedTo?: User | RoutineRelation | string | null
  status?: string
  // 'personal' and 'suggested' routines belong to their client: staff only read them.
  origin?: 'coach' | 'personal' | 'suggested'
}

export type RoutineTemplatePayload = RoutineDefinition

export interface RoutinePayload extends RoutineDefinition {
  assignedTo: string
  status?: string
}

export function getTemplates<T = RoutineTemplate[]>() {
  return apiClient<T>('/routine-templates')
}

export function createTemplate(data: RoutineTemplatePayload) {
  return apiClient('/routine-templates', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateTemplate(id: string, data: RoutineTemplatePayload) {
  return apiClient(`/routine-templates/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export function deleteTemplate(id: string) {
  return apiClient(`/routine-templates/${id}`, {
    method: 'DELETE',
  })
}

export function assignTemplateToClient(templateId: string, clientId: string) {
  return apiClient(`/routine-templates/${templateId}/assign`, {
    method: 'POST',
    body: JSON.stringify({ clientId }),
  })
}

export function getRoutines<T = unknown[]>() {
  return apiClient<T>('/routines')
}

export function createRoutine(data: RoutinePayload) {
  return apiClient('/routines', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateRoutine(id: string, data: RoutinePayload) {
  return apiClient(`/routines/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteRoutine(id: string) {
  return apiClient(`/routines/${id}`, {
    method: 'DELETE',
  })
}

export function getPayments<T = unknown[]>() {
  return apiClient<T>('/payments')
}

export function redeemPaymentPin(pin: string, paymentMethod?: CashierPaymentMethod) {
  return apiClient('/payments/redeem', {
    method: 'PATCH',
    body: JSON.stringify({ pin: pin.trim(), ...(paymentMethod ? { paymentMethod } : {}) }),
  })
}

export interface PaymentRelation {
  id?: string
  _id?: string
  name?: string
  nombre?: string
}

export interface Payment {
  id?: string
  _id?: string
  user?: PaymentRelation | string
  userId?: PaymentRelation | string
  planName?: string
  plan?: PaymentRelation | string
  planId?: PaymentRelation | string
  amount: number | string
  source?: string
  paymentDate?: string
  createdAt?: string
  reference?: string
  status: string
  // Set when a membership promotion priced the payment.
  promotionId?: string | null
  listPrice?: number
  discountApplied?: number
  cancelReason?: string
  reversal?: { at: string; reason: string; daysReturned?: number; planRestored?: boolean } | null
}

// A key that identifies one commercial operation: sending it again (double click, retry after a lost connection)
// returns the operation already made instead of charging twice.
export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

// Cancels a pending payment: its PIN stops working. The record stays in the history.
export function cancelPayment(id: string, reason?: string) {
  return apiClient<{ payment: Payment }>(`/payments/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

// Reverts a paid payment: the membership loses the time it still gave and, if it was the latest payment, gets
// back its previous plan. The payment stays in the history as reverted. No money is refunded.
export function revertPayment(id: string, reason: string) {
  return apiClient<{ payment: Payment }>(`/payments/${id}/revert`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export function updatePayment(id: string, paymentData: PaymentPayload) {
  return apiClient(`/payments/${id}`, {
    method: 'PUT',
    body: JSON.stringify(paymentData),
  })
}

export interface SaleRelation {
  id?: string
  _id?: string
  name?: string
  nombre?: string
}

export interface SaleItem {
  productId: SaleRelation | string
  quantity: number
  price?: number | string
  name?: string
}

export interface Sale {
  id?: string
  _id?: string
  userId?: SaleRelation | string
  items: SaleItem[]
  totalAmount: number | string
  status: string
  createdAt?: string
  date?: string
}

export interface SalePayload {
  userId: string
  items: Array<{ productId: string; quantity: number }>
  status: string
  promotionId?: string
  gymId?: string
  // The total shown; the API refuses the sale (409 price_changed) if its price differs.
  expectedTotal?: number
}

// The API's price of a store order: every screen shows this, never a total of its own.
export interface StoreQuoteLine {
  productId: string
  quantity: number
  name: string | null
  unitPrice: number
  subtotal: number
  stock: number
  available: boolean
  missing: boolean
  discountable: boolean
}

export interface StoreQuote {
  currency: string
  gymId: string
  items: StoreQuoteLine[]
  subtotal: number
  discount: number
  total: number
  available: boolean
  promotion: { id: string; title: string; discountPercentage: number; validUntil: string | null } | null
  warnings: Array<{ code: string; message: string; productId?: string }>
}

export function quoteSale(data: { userId?: string; items: Array<{ productId: string; quantity: number }>; promotionId?: string; gymId?: string }) {
  return apiClient<{ quote: StoreQuote }>('/sales/quote', { method: 'POST', body: JSON.stringify(data) })
}

export function getSales<T = unknown[]>() {
  return apiClient<T>('/sales')
}

export function redeemSalePin(pin: string, paymentMethod?: CashierPaymentMethod) {
  return apiClient('/sales/redeem', {
    method: 'PATCH',
    body: JSON.stringify({ pin: pin.trim(), ...(paymentMethod ? { paymentMethod } : {}) }),
  })
}

export function updateSale(id: string, data: Partial<SalePayload> & { reason?: string }) {
  const statusMap: Record<string, string> = {
    pagado: 'paid',
    pendiente: 'pending',
    cancelado: 'cancelled',
    cancelada: 'cancelled',
  }
  const normalizedData = data.status
    ? { ...data, status: statusMap[data.status.toLowerCase()] || data.status }
    : data

  return apiClient(`/sales/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(normalizedData),
  })
}

// Reports clients send from the app about broken equipment.
export type MaintenanceStatus = 'pending' | 'in_progress' | 'resolved'

export interface MaintenanceReport {
  _id: string
  gymId?: string
  equipment: { _id: string; name?: string; zone?: string; brand?: string; status?: string } | null
  reportedBy: { _id: string; name?: string; email?: string } | null
  description: string
  status: MaintenanceStatus
  adminNote?: string
  // Whether the report holds one unit of the equipment out of service.
  equipmentOutOfService?: boolean
  resolvedAt?: string
  createdAt: string
}

export function getMaintenanceReports(status?: MaintenanceStatus) {
  return apiClient<{ reports: MaintenanceReport[] }>(`/maintenance/reports${status ? `?status=${status}` : ''}`)
}

// Resolving always gives the unit back; while in progress equipmentStatus takes one unit out of service or returns it.
export function updateMaintenanceReport(id: string, data: {
  status: 'in_progress' | 'resolved'
  equipmentStatus?: 'available' | 'out_of_service'
  adminNote?: string
}) {
  return apiClient<{ report: MaintenanceReport }>(`/maintenance/reports/${id}`, { method: 'PATCH', body: JSON.stringify(data) })
}

// Payments are no longer deleted: the API cancels a pending one and reverts a paid one (which needs a reason).
export function deletePayment(id: string, reason?: string) {
  return apiClient(`/payments/${id}`, {
    method: 'DELETE',
    ...(reason ? { body: JSON.stringify({ reason }) } : {}),
  })
}

// What the payment form can set; reverted is only reached through revertPayment.
export type PaymentStatus = 'paid' | 'pending' | 'cancelled'

export interface PaymentPayload {
  userId: string
  planId: string
  // Ignored by the API when promotionId is sent: it prices the plan with the promotion.
  amount: number
  promotionId?: string | null
  source: 'reception'
  paymentDate: string
  reference?: string
  status: PaymentStatus
  gymId?: string
  // The client's pending request (PIN) this paid charge replaces; the API cancels it in the same operation.
  replacesPaymentId?: string
}

// Stock changes of the gyms the user sees (sales, counts, initial stock), newest first.
export function getInventoryMovements(params: { productId?: string; gymId?: string; page?: number; limit?: number } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]))
  return apiClient<{ movements: import('../types').InventoryMovement[]; total: number; page: number; limit: number }>(`/products/movements?${query}`)
}

export function getProducts<T = unknown[]>() {
  return apiClient<T>('/products')
}

export function createProduct(data: any) {
  return apiClient('/products', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateProduct(id: string, data: any) {
  return apiClient(`/products/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteProduct(id: string) {
  return apiClient(`/products/${id}`, {
    method: 'DELETE',
  })
}

// Units that arrived for one gym; a unit cost becomes the product's cost from now on.
export function restockProduct(id: string, data: { quantity: number; unitCost?: number | null; reason?: string; gymId?: string }) {
  return apiClient<{ quantityBefore: number; quantity: number; cost: number | null }>(`/products/${id}/restock`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

// The minimum stock of a product in one gym (null goes back to the default threshold).
export function setProductMinStock(id: string, data: { minQuantity: number | null; gymId?: string }) {
  return apiClient<{ minQuantity: number | null }>(`/products/${id}/min-stock`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function getInventoryStats(params: { gymId?: string; from?: string; to?: string } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value))
  return apiClient<import('../types').InventoryStats>(`/products/stats?${query}`)
}

export interface EquipmentPayload {
  name: string
  zone: string
  brand: string
  type: string
  imageUrl?: string
  totalQuantity: number
  maintenanceQuantity: number
  status: EquipmentStatus
  equipmentCategory?: string
  // Item of SIRID's master catalog; null registers custom equipment.
  catalogItemId?: string | null
  gymId?: string
}

export function getEquipment<T = Equipment[]>() {
  return apiClient<T>('/equipment')
}

// Visible items of SIRID's master catalog, to pick one when registering equipment.
export function getEquipmentCatalog() {
  return apiClient<{ items: EquipmentCatalogItem[] }>('/equipment/catalog')
}

export function createEquipment(data: EquipmentPayload) {
  return apiClient('/equipment', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateEquipment(id: string, data: EquipmentPayload) {
  return apiClient(`/equipment/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteEquipment(id: string) {
  return apiClient(`/equipment/${id}`, {
    method: 'DELETE',
  })
}

export interface Exercise {
  id?: string
  _id?: string
  name: string
  originalName?: string
  muscleGroup: string
  equipment?: string | null
  videoUrl?: string
}

export interface ExercisePayload {
  name: string
  muscleGroup: string
  equipment: string | null
  videoUrl: string | null
}

export function getExercises<T = Exercise[]>() {
  return apiClient<T>('/exercises')
}

export function createExercise(data: ExercisePayload) {
  return apiClient('/exercises', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateExercise(id: string, data: ExercisePayload) {
  return apiClient(`/exercises/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteExercise(id: string) {
  return apiClient(`/exercises/${id}`, {
    method: 'DELETE',
  })
}

export function getPromotions<T = unknown[]>(appliesTo?: 'store' | 'membership') {
  return apiClient<T>(appliesTo ? `/promotions?appliesTo=${appliesTo}` : '/promotions')
}

export interface PromotionPayload {
  title: string
  description: string
  discountPercentage: number
  validUntil?: string
  isActive: boolean
  imageUrl?: string
  appliesTo: 'store' | 'membership'
  applicableProducts?: string[]
  applicablePlans?: string[]
  requiredDocument?: 'student_id' | null
}

export function createPromotion(data: PromotionPayload) {
  return apiClient('/promotions', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updatePromotion(id: string, data: PromotionPayload) {
  return apiClient(`/promotions/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deletePromotion(id: string) {
  return apiClient(`/promotions/${id}`, {
    method: 'DELETE',
  })
}

export function getInventory<T = unknown[]>() {
  return apiClient<T>('/inventory')
}

export function getStoreProducts<T = unknown[]>() {
  return apiClient<T>('/store/products')
}
export interface Gym {
  id: string
  name: string
  address: string
  // IANA name; the gym's days and hours (plan schedules, attendance, access log) follow it.
  timezone: string
  // Most people inside at once; null when no limit is set.
  capacity: number | null
  joinCode: string | null
}

export interface GymPayload {
  name: string
  address?: string
  timezone: string
  capacity: number | null
}

export interface AccessDevice {
  id: string
  name: string
  gymId: string
  keyPreview: string
  lastSeenAt: string | null
  revokedAt: string | null
  createdAt: string
}

export interface AccessResult {
  id?: string
  event: 'check-in' | 'check-out'
  occurredAt: string
  gymId: string
  userId: string
  userName: string
}

export interface GymLimits {
  activeGyms: number
  gymLimit: number
}

export function getGyms() {
  return apiClient<{ gyms: Gym[]; limits?: GymLimits }>('/gyms')
}

// Only the owner opens gyms, up to the limit SIRID set.
export function createGym(payload: GymPayload) {
  return apiClient<{ gym: Gym; gyms: SessionGym[] }>('/gyms', { method: 'POST', body: JSON.stringify(payload) })
}

// Owners edit every gym; managers the gyms they run.
export function updateGym(gymId: string, payload: GymPayload) {
  return apiClient<{ gym: Gym; gyms: SessionGym[] }>(`/gyms/${gymId}`, { method: 'PATCH', body: JSON.stringify(payload) })
}

export function regenerateJoinCode(gymId: string) {
  return apiClient<{ gym: Gym }>(`/gyms/${gymId}/join-code`, { method: 'POST' })
}

export function getAccessDevices() {
  return apiClient<{ devices: AccessDevice[] }>('/access-devices')
}

// The key comes back only once; the API stores its hash.
export function createAccessDevice(data: { name: string; gymId?: string }) {
  return apiClient<{ device: AccessDevice; key: string }>('/access-devices', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function revokeAccessDevice(id: string) {
  return apiClient<{ device: AccessDevice }>(`/access-devices/${id}`, { method: 'DELETE' })
}

// Staff scanning a client's QR; gymId is required in the all-gyms view.
// The API answers 401 for an expired or invalid QR, which must not sign the receptionist out.
export function registerQrAccess(data: { qrToken: string; gymId?: string }) {
  return apiClient<{ accepted: boolean; access: AccessResult }>('/iot/access', {
    method: 'POST',
    body: JSON.stringify(data),
  }, { sessionOn401: 'keep' })
}

// Reception lets a client in without a QR (the turnstile or the phone failed): same rules, and it counts for the streak.
export function registerManualAccess(data: { userId: string; gymId?: string }) {
  return apiClient<{ accepted: boolean; access: AccessResult }>('/access/manual', {
    method: 'POST',
    body: JSON.stringify(data),
  }, { sessionOn401: 'keep' })
}

export type DocumentKind = 'staff' | 'client'
export type DocumentStatus = 'pending' | 'verified' | 'rejected'
export type DocumentCategory = 'cv' | 'identification' | 'fiscal' | 'certification' | 'availability' | 'evaluation' | 'student_id' | 'other'
export type DocumentAction = 'upload' | 'view' | 'download' | 'verify' | 'reject' | 'delete' | 'purge'

export interface DocumentPerson {
  id: string
  name: string
  lastName?: string
  email?: string
}

export interface GymDocument {
  id: string
  owner: DocumentPerson | string | null
  kind: DocumentKind
  category: DocumentCategory
  originalName: string
  mimeType: string
  size: number
  status: DocumentStatus
  rejectionReason: string
  validUntil: string | null
  reviewedBy: DocumentPerson | string | null
  reviewedAt: string | null
  uploadedBy: DocumentPerson | string | null
  createdAt: string
}

export interface DocumentLog {
  id: string
  action: DocumentAction
  actor: DocumentPerson | null
  owner: DocumentPerson | null
  document: { id: string; originalName: string; category: DocumentCategory; kind: DocumentKind } | null
  ip: string
  createdAt: string
}

export function getDocuments(params: { kind?: DocumentKind; status?: DocumentStatus; ownerId?: string } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value) as [string, string][]).toString()
  return apiClient<{ documents: GymDocument[] }>(`/documents${query ? `?${query}` : ''}`)
}

export function uploadDocument(data: { file: File; category: DocumentCategory; ownerId: string }) {
  const formData = new FormData()
  formData.append('category', data.category)
  formData.append('ownerId', data.ownerId)
  formData.append('file', data.file)
  return apiClient<{ document: GymDocument }>('/documents', { method: 'POST', body: formData })
}

// A link to R2 that expires in a few minutes; each one is recorded in the log.
export function getDocumentUrl(id: string, download = false) {
  return apiClient<{ url: string }>(`/documents/${id}/url${download ? '?download=1' : ''}`)
}

export function reviewDocument(id: string, data: { status: 'verified' | 'rejected'; rejectionReason?: string; validUntil?: string }) {
  return apiClient<{ document: GymDocument }>(`/documents/${id}/review`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export function deleteDocument(id: string) {
  return apiClient<{ document: GymDocument }>(`/documents/${id}`, { method: 'DELETE' })
}

export function getDocumentLogs(params: { ownerId?: string; limit?: number } = {}) {
  const query = new URLSearchParams()
  if (params.ownerId) query.set('ownerId', params.ownerId)
  if (params.limit) query.set('limit', String(params.limit))
  return apiClient<{ logs: DocumentLog[] }>(`/documents/logs${query.size ? `?${query}` : ''}`)
}

// Destroys every file of the person in R2 (an LFPDPPP request made in person); owners only. The log keeps the records.
export function purgeUserDocuments(userId: string) {
  return apiClient<{ purged: number }>(`/documents/users/${userId}/purge`, { method: 'POST' })
}

// SIRID master panel: organizations with counts only, never the people inside them.
export interface PlatformOrganization {
  id: string
  name: string
  slug: string
  legalName: string | null
  rfc: string | null
  status: OrganizationStatus
  statusReason: string | null
  gymLimit: number
  // A demo or test organization: pilot analytics leave it out unless asked.
  isTest: boolean
  allowedTransitions: OrganizationStatus[]
  createdAt: string
  approvedAt: string | null
  owner: { name: string; lastName: string; email: string; phone: string | null } | null
  counts: { gyms: number; staff: number; clients: number; activeMemberships: number }
  gyms?: { id: string; name: string; address: string; timezone: string; isActive: boolean; createdAt: string }[]
  // The GymGo plan without payment details. No planCode: created before billing, keeps every feature.
  subscription: {
    planCode: string | null
    status: SubscriptionStatus
    phase: 'ok' | 'grace' | 'expired'
    method: SubscriptionMethod | null
    renews: boolean
    trialEndsAt: string | null
    currentPeriodEnd: string | null
    graceEndsAt: string | null
  }
}

// What SIRID sets by hand: a longer trial, a period paid outside the web, or a plan sold by its team (no expiry).
export type OrganizationSubscriptionUpdate =
  | { status: 'trialing'; trialEndsAt: string }
  | { status: 'active'; planCode: string; currentPeriodEnd: string; gymLimit?: number }
  | { status: 'manual'; planCode: string; gymLimit?: number }

export function updateOrganizationSubscription(id: string, payload: OrganizationSubscriptionUpdate) {
  return apiClient<{ organization: PlatformOrganization }>(
    `/platform/organizations/${id}/subscription`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    { withGym: false },
  )
}

// Public catalog of GymGo plans (the same one the web sells).
export function getSaasPlans() {
  return apiClient<{ plans: SaasPlan[]; trialDays: number; graceDays: number }>('/saas-plans', {}, { withGym: false })
}

export function getPlatformOrganizations(params: { status?: OrganizationStatus; search?: string } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value) as [string, string][]).toString()
  return apiClient<{ organizations: PlatformOrganization[]; statusCounts: Record<OrganizationStatus, number> }>(
    `/platform/organizations${query ? `?${query}` : ''}`,
    {},
    { withGym: false },
  )
}

export function getPlatformOrganization(id: string) {
  return apiClient<{ organization: PlatformOrganization }>(`/platform/organizations/${id}`, {}, { withGym: false })
}

export function updateOrganizationStatus(id: string, payload: { status: Exclude<OrganizationStatus, 'pending'>; reason?: string }) {
  return apiClient<{ organization: PlatformOrganization }>(
    `/platform/organizations/${id}/status`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    { withGym: false },
  )
}

export function updateOrganizationGymLimit(id: string, gymLimit: number) {
  return apiClient<{ organization: PlatformOrganization }>(
    `/platform/organizations/${id}`,
    { method: 'PATCH', body: JSON.stringify({ gymLimit }) },
    { withGym: false },
  )
}

export function updateOrganizationTestFlag(id: string, isTest: boolean) {
  return apiClient<{ organization: PlatformOrganization }>(
    `/platform/organizations/${id}`,
    { method: 'PATCH', body: JSON.stringify({ isTest }) },
    { withGym: false },
  )
}

// Pilot analytics (SIRID only): aggregated reports, "<5" for cells of 1 to 4 members.
export type AnalyticsReportName = 'adoption' | 'cohorts' | 'impact' | 'features' | 'workouts' | 'baseline'
export type AnalyticsCell = string | number | null
export interface AnalyticsTable {
  title: string
  columns: { key: string; label: string }[]
  rows: Record<string, AnalyticsCell>[]
}
export interface AnalyticsReport {
  report: AnalyticsReportName
  scope: { organizationId: string | null; gymId: string | null; from: string; to: string; includeTest: boolean }
  organizations: number
  tables: Record<string, AnalyticsTable>
  notes: string[]
}
export interface AnalyticsQuery {
  organizationId?: string
  gymId?: string
  from?: string
  to?: string
  includeTest?: boolean
}
export interface AnalyticsFilterOrganization {
  id: string
  name: string
  isTest: boolean
  status: OrganizationStatus
  gyms: { id: string; name: string; isActive: boolean }[]
}
export interface AnalyticsBaselineEntry {
  id: string
  organizationId: string
  month: string
  activeMembers: number
  newMembers: number
  churned: number
  note: string | null
  updatedAt: string
}

function analyticsParams(query: AnalyticsQuery) {
  const params = new URLSearchParams()
  if (query.organizationId) params.set('organizationId', query.organizationId)
  if (query.gymId) params.set('gymId', query.gymId)
  if (query.from) params.set('from', query.from)
  if (query.to) params.set('to', query.to)
  if (query.includeTest) params.set('includeTest', 'true')
  return params
}

export function getAnalyticsFilters() {
  return apiClient<{ organizations: AnalyticsFilterOrganization[] }>('/platform/analytics/filters', {}, { withGym: false })
}

export function getAnalyticsReport(report: AnalyticsReportName, query: AnalyticsQuery) {
  const params = analyticsParams(query)
  return apiClient<AnalyticsReport>(`/platform/analytics/${report}${params.size ? `?${params}` : ''}`, {}, { withGym: false })
}

// Downloads one table of a report as CSV.
export async function downloadAnalyticsCsv(report: AnalyticsReportName, table: string, query: AnalyticsQuery) {
  const params = analyticsParams(query)
  params.set('format', 'csv')
  params.set('table', table)
  const headers = new Headers()
  const token = localStorage.getItem('token')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${API_BASE_URL}/platform/analytics/${report}?${params}`, { headers })
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as ApiErrorPayload
    if (response.status === 401) clearStoredSession()
    throw new ApiError(data.error || data.message || 'No se pudo exportar.', data, response.status)
  }
  const blob = await response.blob()
  const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? `analitica-${report}-${table}.csv`
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function getAnalyticsBaselineEntries(organizationId?: string) {
  const query = organizationId ? `?organizationId=${organizationId}` : ''
  return apiClient<{ entries: AnalyticsBaselineEntry[] }>(`/platform/analytics/baseline-entries${query}`, {}, { withGym: false })
}

export function saveAnalyticsBaselineEntry(payload: { organizationId: string; month: string; activeMembers: number; newMembers: number; churned: number; note?: string | null }) {
  return apiClient<{ entry: AnalyticsBaselineEntry }>(
    '/platform/analytics/baseline-entries',
    { method: 'PUT', body: JSON.stringify(payload) },
    { withGym: false },
  )
}

export function deleteAnalyticsBaselineEntry(id: string) {
  return apiClient<void>(`/platform/analytics/baseline-entries/${id}`, { method: 'DELETE' }, { withGym: false })
}

// F4 4.6: SIRID support tools — API health, incident history, error log and one organization's diagnosis.
type ServiceStatus = 'ok' | 'down' | 'not_configured'

export interface PlatformHealth {
  status: 'ok' | 'degraded' | 'down'
  checks: {
    api: { status: ServiceStatus }
    database: { status: ServiceStatus; latencyMs: number | null }
    mail: { status: ServiceStatus }
    storage: { status: ServiceStatus }
    payments: { status: ServiceStatus; mode: string }
  }
  uptimeSeconds: number
  time: string
  metrics: {
    windowMinutes: number
    requests: number
    serverErrors: number
    errorRate: number
    latencyMs: { p50: number | null; p95: number | null; max: number | null }
  }
  process: { node: string; rssMb: number; heapUsedMb: number }
  alerts: { email: 'configured' | 'not_configured' }
}

export interface PlatformIncident {
  _id: string
  kind: string
  subject: string
  detail: string
  emailed: boolean
  occurredAt: string
  createdAt: string
}

export interface PlatformErrorEntry {
  _id: string
  // app: a screen of the mobile app that could not draw (method is the platform, path the screen).
  source: 'request' | 'process' | 'app'
  status: number | null
  message: string
  stack: string
  method: string
  path: string
  userId: string | null
  organizationId: string | null
  organizationName: string | null
  createdAt: string
}

export interface OrganizationDiagnostics {
  organization: PlatformOrganization
  features: { iot: boolean }
  findings: { level: 'error' | 'warning'; message: string }[]
  gyms: {
    id: string
    name: string
    timezone: string
    isActive: boolean
    devices: { id: string; name: string; keyPreview: string; lastSeenAt: string | null; revokedAt: string | null; createdAt: string }[]
    access: {
      checkIns: number
      denied: number
      checkIns24h: number
      denied24h: number
      byDevice: number
      byStaff: number
      offlinePass: number
      lastEventAt: string | null
      deniedReasons: { code: string | null; message: string | null; count: number }[]
    }
    live: { available: boolean; reception: number; managers: number; coaches: number }
  }[]
  people: { gyms: number; staff: number; clients: number; activeMemberships: number; pushEnabledClients: number; legacyPending: number }
  errors: {
    last24h: number
    last7d: number
    latest: { id: string; status: number | null; method: string; path: string; message: string; createdAt: string }[]
  }
  generatedAt: string
}

export function getPlatformHealth() {
  return apiClient<PlatformHealth>('/platform/health', {}, { withGym: false })
}

export function getPlatformIncidents(limit = 50) {
  return apiClient<{ incidents: PlatformIncident[] }>(`/platform/incidents?limit=${limit}`, {}, { withGym: false })
}

export function getPlatformErrors(filters: { id?: string; organizationId?: string; days?: number; limit?: number } = {}) {
  return apiClient<{ errors: PlatformErrorEntry[] }>(`/platform/errors${queryString(filters)}`, {}, { withGym: false })
}

export function getOrganizationDiagnostics(id: string) {
  return apiClient<OrganizationDiagnostics>(`/platform/organizations/${id}/diagnostics`, {}, { withGym: false })
}

// Etapa 6: a client's consent for one gym's staff to see their history from every organization.
export type HistoryShareStatus = 'pending' | 'approved' | 'rejected' | 'revoked'

export interface HistoryShare {
  id: string
  status: HistoryShareStatus
  includeSensitive: boolean
  requestedAt: string
  respondedAt: string | null
  revokedAt: string | null
  clientId: string
  clientName?: string
  gym: { id: string; name: string | null }
  organization: { id: string; name: string | null }
  requestedBy: { id: string; name: string | null } | null
}

export interface HistoryOrigin {
  organization: { id: string; name: string | null }
  gym: { id: string; name: string | null } | null
}

export interface SharedWorkout extends HistoryOrigin {
  _id: string
  routineTitle: string
  // Trained with the client's own routine (or a saved GymGo suggestion) instead of a coach's.
  routineOrigin?: 'coach' | 'personal' | 'suggested'
  routineGoal?: string
  completedAt: string
  durationMinutes: number
  totalVolumeKg: number
  caloriesBurned?: number
  perceivedExertion?: number
  clientNotes?: string
  completedSets?: number
}

export interface SharedRoutine extends HistoryOrigin {
  id?: string
  _id?: string
  title: string
  goal?: string
  status?: string
  updatedAt?: string
}

export interface SharedHistory {
  share: HistoryShare
  client: { id: string; name: string | null }
  workouts: SharedWorkout[]
  routines: SharedRoutine[]
  sensitive: { weightKg: number | null; heightCm: number | null; restrictions: string } | null
}

export interface HistoryAccessLogEntry {
  id: string
  viewer: { id: string; name: string | null }
  client: { id: string; name: string | null }
  gym: { id: string; name: string | null }
  sections: ('workouts' | 'routines' | 'sensitive')[]
  createdAt: string
}

export function getHistoryShares(clientId?: string) {
  return apiClient<{ shares: HistoryShare[] }>(`/history-shares${clientId ? `?clientId=${clientId}` : ''}`)
}

// In the all-gyms view the gym that asks is required.
export function requestHistoryShare(payload: { clientId: string; gymId?: string }) {
  return apiClient<{ share: HistoryShare }>('/history-shares', { method: 'POST', body: JSON.stringify(payload) })
}

export function getSharedHistory(shareId: string) {
  return apiClient<SharedHistory>(`/history-shares/${shareId}/history`)
}

export function getHistoryAccessLogs(clientId?: string) {
  return apiClient<{ logs: HistoryAccessLogEntry[] }>(`/history-shares/logs${clientId ? `?clientId=${clientId}` : ''}`)
}

export type StaffInvitationStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired'

// A gym's offer to an existing GymGo account to join its staff; it takes effect when the person accepts.
export interface StaffInvitation {
  id: string
  email: string
  roles: GymRole[]
  status: StaffInvitationStatus
  gym: { id: string; name: string | null }
  organization: { id: string; name: string | null }
  invitedBy: { id: string; name: string | null } | null
  createdAt: string
  expiresAt: string
  respondedAt: string | null
}

export function getStaffInvitations() {
  return apiClient<{ invitations: StaffInvitation[] }>('/staff-invitations')
}

// The API answers the same whether the account exists or not; `message` says so.
export function createStaffInvitation(payload: { email: string; roles: GymRole[]; gymId?: string }) {
  return apiClient<{ invitation: StaffInvitation; message: string }>('/staff-invitations', { method: 'POST', body: JSON.stringify(payload) })
}

export function cancelStaffInvitation(invitationId: string) {
  return apiClient<{ invitation: StaffInvitation }>(`/staff-invitations/${invitationId}/cancel`, { method: 'POST' })
}

// The signed-in person's own invitations, from any organization.
export function getMyStaffInvitations() {
  return apiClient<{ invitations: StaffInvitation[] }>('/staff-invitations/me', {}, { withGym: false })
}

export function respondToStaffInvitation(invitationId: string, answer: 'accept' | 'reject') {
  return apiClient<{ invitation: StaffInvitation }>(`/staff-invitations/me/${invitationId}/${answer}`, { method: 'POST' }, { withGym: false })
}

export type AnalyticsPeriod = 'day' | 'week' | 'month'

export interface ClientAnalyticsPoint {
  // HH:00 for a day, YYYY-MM-DD for a week or month.
  label: string
  durationMinutes: number
  totalVolumeKg: number
  caloriesBurned: number
}

// Staff only count the sessions the client trained with their organization.
export interface ClientAnalytics {
  clientId: string
  period: AnalyticsPeriod
  date: string
  timezone: string
  totals: { sessionCount: number; durationMinutes: number; totalVolumeKg: number; caloriesBurned: number }
  bestLift: { weightKg: number; exerciseName?: string; completedAt: string } | null
  chartData: ClientAnalyticsPoint[]
}

export function getClientAnalytics(clientId: string, params: { period: AnalyticsPeriod; date: string; timezone: string }) {
  const query = new URLSearchParams(params).toString()
  return apiClient<ClientAnalytics>(`/analytics/client/${clientId}?${query}`)
}

// Notes of the active organization; a Coach only edits those of their assigned clients.
export function updateClientObservations(clientId: string, observations: string) {
  return apiClient<{ user: { id: string; observations: string } }>(`/users/${clientId}/observations`, {
    method: 'PATCH',
    body: JSON.stringify({ observations }),
  })
}

// Days and hours are local to each gym's time zone; `timezone` is null when the visible gyms use several.
export interface OperationsDashboard {
  period: 'day' | 'week'
  timezone: string | null
  timezones: string[]
  today: { checkIns: number; checkOuts: number }
  currentOccupancy: number
  dailyAttendance: Array<{ date: string; checkIns: number; checkOuts: number }>
  hourlyDemand: Array<{ hour: number; checkIns: number }>
  peakHour: { hour: number; checkIns: number } | null
}

export function getOperationsDashboard(period: 'day' | 'week') {
  return apiClient<OperationsDashboard>(`/analytics/dashboard?period=${period}`)
}

export interface OccupancyGym {
  id: string
  name: string
  timezone: string
  capacity: number | null
  count: number
  // Newest first.
  people: Array<{ id: string; name: string; since: string }>
}

// Who is inside each visible gym right now.
export function getOccupancy() {
  return apiClient<{ generatedAt: string; gyms: OccupancyGym[] }>('/access/occupancy')
}

export type AccessLogEvent = 'check-in' | 'check-out' | 'denied'

// Socket `access:recorded`: an entry, an exit or a refused attempt at one of the user's gyms.
export interface AccessRecordedEvent {
  id: string
  event: AccessLogEvent
  occurredAt: string
  gymId: string
  userId: string
  userName: string
  reason?: { code: string; message: string }
}

export interface AccessLogEntry {
  id: string
  occurredAt: string
  event: AccessLogEvent
  // auto: the API closed a check-in left open when the client entered another gym.
  source: 'qr' | 'pin' | 'auto' | 'manual'
  reason: { code: string | null; message: string } | null
  gym: { id: string; name: string; timezone: string | null }
  client: { id: string; name: string; email?: string } | null
  validatedBy: string | null
  device: string | null
}

export interface AccessLogFilters {
  gymId?: string
  event?: AccessLogEvent
  // YYYY-MM-DD in each gym's local time; both ends included.
  from?: string
  to?: string
  search?: string
  page?: number
}

export function getAccessLogs(filters: AccessLogFilters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  return apiClient<{ page: number; pageSize: number; total: number; entries: AccessLogEntry[] }>(`/access/logs?${params}`)
}

// Global exercise catalog: read-only for gym staff (exercises their equipment unlocks), editable by SIRID.
export interface CatalogExercise {
  _id: string
  name: string
  muscleGroup: string
  equipment: string | null
  gifUrl: string | null
  imageUrl: string | null
  videoUrl: string | null
  metricType: 'strength' | 'cardio'
  source: 'global' | 'custom'
  isCustom: boolean
  // Global exercises only: whether the gym's equipment unlocks it ('maintenance': only equipment out of service has it).
  availability?: 'available' | 'maintenance' | 'locked'
}

export interface CatalogExerciseDetail extends CatalogExercise {
  secondaryMuscles: string[]
  steps: string[]
  attribution: string | null
}

export interface ExerciseCatalogPage {
  exercises: CatalogExercise[]
  page: number
  limit: number
  total: number
  hasMore: boolean
  unlockedCategories: string[]
  outOfServiceCategories: string[]
}

export interface ExerciseCatalogFilters {
  q?: string
  muscleGroup?: string
  category?: string
  availableOnly?: boolean
  page?: number
}

function queryString(filters: object) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function getExerciseCatalog(filters: ExerciseCatalogFilters) {
  return apiClient<ExerciseCatalogPage>(`/exercises/catalog${queryString(filters)}`)
}

export type ExerciseAvailability = 'available' | 'maintenance' | 'locked'

export interface GymAvailability {
  gymId: string
  name: string
  equipment: { _id: string; name: string; zone: string; family: string; catalogItemId: string | null; imageUrl: string; totalQuantity: number; usableUnits: number; status: string }[]
  unlockedCategories: string[]
  outOfServiceCategories: string[]
  exercises: Record<string, ExerciseAvailability>
}

// Equipment and exercise state at each gym the person can work or train at (all of the staff member's gyms).
export function getExerciseAvailability(exerciseIds: string[] = []) {
  const query = exerciseIds.length ? `?exerciseIds=${exerciseIds.join(',')}` : ''
  return apiClient<{ currentGymId: string; gyms: GymAvailability[] }>(`/exercises/availability${query}`, {}, { withGym: false })
}

export function getCatalogExercise(id: string) {
  return apiClient<{ exercise: CatalogExerciseDetail }>(`/exercises/catalog/${id}`)
}

export interface PlatformExercise {
  _id: string
  sourceId: string
  name: string
  targetMuscle: string
  secondaryMuscles: string[]
  equipment: string
  gifUrl: string
  imageUrl: string | null
  steps: string[]
  metricType: 'strength' | 'cardio'
  attribution: string | null
  origin: 'dataset' | 'sirid'
  isActive: boolean
  lockedFields: string[]
  updatedAt: string
}

export interface PlatformExercisePayload {
  name: string
  targetMuscle: string
  secondaryMuscles: string[]
  equipment: string
  gifUrl: string
  imageUrl: string
  steps: string[]
  metricType: 'strength' | 'cardio'
}

export interface PlatformExerciseFilters {
  q?: string
  muscleGroup?: string
  category?: string
  status?: 'active' | 'inactive' | 'all'
  origin?: 'dataset' | 'sirid' | ''
  page?: number
}

export function getPlatformExercises(filters: PlatformExerciseFilters) {
  return apiClient<{ exercises: PlatformExercise[]; page: number; limit: number; total: number; hasMore: boolean }>(
    `/platform/exercises${queryString(filters)}`,
    {},
    { withGym: false },
  )
}

export function createPlatformExercise(data: PlatformExercisePayload) {
  return apiClient<{ exercise: PlatformExercise }>('/platform/exercises', {
    method: 'POST',
    body: JSON.stringify(data),
  }, { withGym: false })
}

// Uploads a GIF or thumbnail to the catalog's public R2 bucket; save the returned url in gifUrl/imageUrl.
export function uploadPlatformExerciseMedia(file: File, kind: 'gif' | 'image') {
  const formData = new FormData()
  formData.append('kind', kind)
  formData.append('file', file)
  return apiClient<{ key: string; url: string }>('/platform/exercises/media', { method: 'POST', body: formData }, { withGym: false })
}

export function updatePlatformExercise(id: string, data: Partial<PlatformExercisePayload> & { isActive?: boolean; unlock?: string[] }) {
  return apiClient<{ exercise: PlatformExercise }>(`/platform/exercises/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }, { withGym: false })
}

export interface EquipmentCatalogItem {
  _id: string
  slug: string
  name: string
  family: string
  type: 'strength' | 'cardio'
  description: string
  muscleGroups: string[]
  imageUrl: string | null
  // Exercises it unlocks; empty means every exercise of its family.
  exerciseIds: string[]
  exercises?: { _id: string; name: string; equipment: string; isActive: boolean }[]
  origin: 'seed' | 'sirid'
  isActive: boolean
  updatedAt: string
}

export interface EquipmentCatalogPayload {
  name: string
  family: string
  type: 'strength' | 'cardio'
  description: string
  muscleGroups: string[]
  imageUrl: string
  exerciseIds: string[]
}

export interface EquipmentCatalogFilters {
  q?: string
  family?: string
  status?: 'active' | 'inactive' | 'all'
  page?: number
}

export function getPlatformEquipmentCatalog(filters: EquipmentCatalogFilters) {
  return apiClient<{ items: EquipmentCatalogItem[]; page: number; limit: number; total: number; hasMore: boolean }>(
    `/platform/equipment-catalog${queryString(filters)}`,
    {},
    { withGym: false },
  )
}

export function createPlatformEquipmentItem(data: EquipmentCatalogPayload) {
  return apiClient<{ item: EquipmentCatalogItem }>('/platform/equipment-catalog', {
    method: 'POST',
    body: JSON.stringify(data),
  }, { withGym: false })
}

export function updatePlatformEquipmentItem(id: string, data: Partial<EquipmentCatalogPayload> & { isActive?: boolean }) {
  return apiClient<{ item: EquipmentCatalogItem }>(`/platform/equipment-catalog/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }, { withGym: false })
}

/* ===== GymGo plan (what the owner pays SIRID) ===== */

export type PlanFeature = 'iot' | 'occupancy' | 'documents' | 'historyShare'
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'incomplete' | 'manual'
export type SubscriptionMethod = 'card' | 'oxxo' | 'paypal' | 'manual'

export interface OrganizationSubscription {
  planCode: string | null
  planName: string | null
  status: SubscriptionStatus
  // ok: everyone works. grace: only billing for the owner, the team keeps working. expired: the gym is paused.
  phase: 'ok' | 'grace' | 'expired'
  interval: 'month' | 'year' | null
  method: SubscriptionMethod | null
  renews: boolean
  trialEndsAt: string | null
  currentPeriodEnd: string | null
  lapsedAt: string | null
  graceEndsAt: string | null
  daysLeft: number | null
  gymLimit: number | null
  features: PlanFeature[] | null
  pendingPayment: { method: 'oxxo'; planCode: string; interval: string; voucherUrl: string | null; expiresAt: string | null; simulated?: boolean; amount?: number | null } | null
  hasStripeCustomer: boolean
}

export interface PlanPrice {
  subtotal: number
  tax: number
  total: number
}

export interface SaasPlan {
  code: string
  name: string
  description: string
  monthly: PlanPrice | null
  yearly: PlanPrice | null
  gymLimit: number | null
  features: PlanFeature[]
  highlights: string[]
  selfService: boolean
  featured: boolean
}

export interface MySubscriptionResponse {
  organization: { id: string; name: string }
  subscription: OrganizationSubscription
  plans: SaasPlan[]
  payments: { card: boolean; oxxo: boolean; paypal: boolean; testMode: boolean }
}

export interface SubscriptionPaymentEntry {
  id: string
  provider: 'stripe' | 'paypal'
  method: SubscriptionMethod
  reference: string
  planCode: string
  interval: 'month' | 'year'
  amount: number
  currency: string
  periodStart: string
  periodEnd: string
  paidAt: string
}

export function getMySubscription() {
  return apiClient<MySubscriptionResponse>('/subscription', {}, { withGym: false })
}

export function getSubscriptionPayments() {
  return apiClient<{ payments: SubscriptionPaymentEntry[] }>('/subscription/payments', {}, { withGym: false })
}

// Stripe's own page to change the card, switch plan or cancel; it sends the owner back to returnUrl.
export function openBillingPortal(returnUrl: string) {
  return apiClient<{ url: string }>('/subscription/portal', { method: 'POST', body: JSON.stringify({ returnUrl }) }, { withGym: false })
}

// The API refuses what the plan doesn't include (403 feature_not_in_plan) and, once the plan lapsed, everything
// but billing for the owner (402 subscription_required). The layout listens and opens the upgrade modal or billing.
export const PLAN_FEATURE_EVENT = 'gymgo:plan-feature-blocked'
export const SUBSCRIPTION_REQUIRED_EVENT = 'gymgo:subscription-required'

export interface PlanFeatureBlocked {
  feature: PlanFeature | null
  planCode: string | null
  message: string
}

function announcePlanError(status: number, data: { code?: string; feature?: PlanFeature; planCode?: string | null; error?: string }) {
  if (status === 403 && data.code === 'feature_not_in_plan') {
    const detail: PlanFeatureBlocked = { feature: data.feature ?? null, planCode: data.planCode ?? null, message: data.error ?? '' }
    window.dispatchEvent(new CustomEvent(PLAN_FEATURE_EVENT, { detail }))
  } else if (status === 402 && data.code === 'subscription_required') {
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REQUIRED_EVENT))
  }
}

// ---------- Caja (cash desk) ----------

export type CashierPaymentMethod = 'Cash' | 'Card' | 'Transfer'

export interface CashierClientRef {
  id: string
  name: string
  email?: string
}

export interface CashierQueueItem {
  id: string
  kind: 'membership' | 'order'
  client: CashierClientRef | null
  gym: { id: string; name: string }
  amount: number
  currency: string
  createdAt: string
  ageMinutes: number
  planName?: string
  durationDays?: number
  itemCount?: number
  expiresAt?: string | null
}

export function getCashierQueue(params: { type?: 'all' | 'membership' | 'order'; q?: string; page?: number; limit?: number } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]))
  return apiClient<{ items: CashierQueueItem[]; total: number; page: number; limit: number }>(`/cashier/queue?${query}`)
}

interface PopulatedUser { _id: string; name?: string; lastName?: string; email?: string }

export interface CashierPinMatch {
  kind: 'membership' | 'order'
  payment?: { _id: string; user: PopulatedUser | null; planName: string; amount: number; listPrice?: number; discountApplied?: number; durationDays: number; currency: string; createdAt: string }
  order?: { _id: string; userId: PopulatedUser | null; items: Array<{ productId: { name?: string } | null; quantity: number; price: number }>; subtotal?: number; discountApplied?: number; totalAmount: number; createdAt: string; expiresAt?: string | null }
}

export function lookupCashierPin(pin: string) {
  return apiClient<CashierPinMatch>(`/cashier/pin/${encodeURIComponent(pin.trim())}`)
}

export interface CashierMembershipView {
  status: 'pending' | 'active' | 'suspended' | 'expired'
  planId: string | null
  planName: string | null
  price: number | null
  durationDays: number | null
  startsAt: string | null
  expiresAt: string | null
  daysLeft: number
  requiredDocument: string | null
}

export interface CashierClientResult extends CashierClientRef {
  phone: string | null
  membership: { status: CashierMembershipView['status']; planName: string | null; expiresAt: string | null } | null
}

export function searchCashierClients(q: string) {
  return apiClient<{ clients: CashierClientResult[] }>(`/cashier/clients?q=${encodeURIComponent(q.trim())}`)
}

export interface CashierPendingSummary {
  id: string
  planName: string
  amount: number
  currency?: string
  durationDays?: number
  gymId?: string | null
  createdAt?: string
}

export interface CashierHistoryPayment {
  _id: string
  planName: string
  amount: number
  status: string
  paymentMethod?: string
  source?: string
  createdAt: string
  processedAt?: string
}

export interface CashierHistoryOrder {
  _id: string
  items: Array<{ productId: { name?: string } | null; quantity: number }>
  totalAmount: number
  status: string
  paymentMethod?: string
  createdAt: string
  expiresAt?: string | null
}

export interface CashierProfile {
  client: { id: string; name: string; email: string | null; phone: string | null; memberSince: string | null }
  membership: CashierMembershipView | null
  documents: Array<{ category: string; status: string; validUntil: string | null }>
  pendingPayment: CashierPendingSummary | null
  pendingOrders: CashierHistoryOrder[]
  recentPayments: CashierHistoryPayment[]
  recentOrders: CashierHistoryOrder[]
}

export function getCashierClient(id: string) {
  return apiClient<CashierProfile>(`/cashier/clients/${id}`)
}

export interface CheckoutPayload {
  userId: string
  gymId?: string
  membership?: { planId: string; promotionId?: string; replacesPaymentId?: string } | null
  items: Array<{ productId: string; quantity: number }>
  promotionId?: string
}

export interface CheckoutMembershipQuote {
  plan: { id: string; name: string; price: number; durationDays: number }
  listPrice: number
  discount: number
  amount: number
  promotion: { promotionId: string; title: string; discountPercentage: number } | null
  promotions: Array<{ promotionId: string; title: string; discountPercentage: number; eligible: boolean | null; amount: number; requiredDocument: string | null }>
  kind: 'first' | 'renewal'
  startsAt: string
  expiresAt: string
  pendingPayment: CashierPendingSummary | null
  notices: Array<{ code: string; message: string }>
}

export interface CheckoutQuote {
  gymId: string
  membership: CheckoutMembershipQuote | null
  store: StoreQuote | null
  total: number
  currency: string
}

export function quoteCheckout(payload: CheckoutPayload) {
  return apiClient<{ quote: CheckoutQuote }>('/cashier/quote', { method: 'POST', body: JSON.stringify(payload) })
}

export interface CheckoutResult {
  checkoutId: string
  total: number
  replayed?: boolean
  payment: { _id: string; planName: string; amount: number; membershipPeriod?: { startsAt: string; endsAt: string } } | null
  order: { _id: string; totalAmount: number } | null
}

// Charges the membership and products in one server transaction; the same key returns the same checkout.
export function checkoutCashier(payload: CheckoutPayload & { paymentMethod: CashierPaymentMethod; expectedTotal: number; reference?: string }, idempotencyKey: string) {
  return apiClient<CheckoutResult>('/cashier/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'Idempotency-Key': idempotencyKey },
  })
}

// The new quote the API returns when the total changed between showing it and charging.
export function changedQuote(error: unknown): CheckoutQuote | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const data = error.response.data as { code?: string; quote?: CheckoutQuote }
  return data.code === 'price_changed' && data.quote ? data.quote : null
}

// ---------- Movimientos comerciales ----------

export type MovementKind = 'membership' | 'order' | 'adjustment'

export interface CommercialMovement {
  id: string
  kind: MovementKind
  at: string
  status: 'pending' | 'paid' | 'cancelled' | 'reverted' | 'recorded'
  amount: number | null
  discount: number
  method: string | null
  description: string | null
  reason?: string | null
  itemCount?: number
  change?: number
  quantityBefore?: number
  quantityAfter?: number
  checkoutId: string | null
  client: { id: string; name: string | null } | null
  staff: { id: string; name: string | null } | null
  gym: { id: string; name: string }
}

export interface MovementSummary {
  collected: { total: number; count: number; byMethod: Record<string, number>; byKind: { membership: number; order: number }; discounts: number }
  pending: { total: number; count: number }
  cancelled: { total: number; count: number }
  reverted: { total: number; count: number }
  adjustments: { count: number }
}

export interface MovementFilters {
  from?: string
  to?: string
  type?: 'all' | MovementKind
  status?: string
  method?: string
  userId?: string
  staffId?: string
  page?: number
  limit?: number
}

const toQuery = (params: object) => new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]))

export function getMovements(filters: MovementFilters) {
  return apiClient<{ items: CommercialMovement[]; total: number; page: number; limit: number; summary: MovementSummary; timezone: string }>(`/commercial/movements?${toQuery(filters)}`)
}

export interface MovementEvent {
  type: string
  at: string
  by: { id: string; name: string | null } | null
  from?: string
  to?: string
  reason?: string
}

export interface MovementDetail {
  kind: 'membership' | 'order'
  record: Record<string, unknown> & { _id: string; status: string; createdAt: string }
  timeline: MovementEvent[]
  related: { kind: 'membership' | 'order'; _id: string; amount?: number; totalAmount?: number; planName?: string; status: string } | null
  stockMovements: Array<{ _id: string; productId: { name?: string } | null; change: number; quantityBefore: number; quantityAfter: number }>
}

export function getMovement(kind: 'membership' | 'order', id: string) {
  return apiClient<MovementDetail>(`/commercial/movements/${kind}/${id}`)
}

export interface CashCut {
  date: string
  timezone: string
  summary: MovementSummary
  byStaff: Array<{ id: string | null; name: string; total: number; count: number; byMethod: Record<string, number> }>
}

export function getCashCut(params: { date?: string; staffId?: string } = {}) {
  return apiClient<CashCut>(`/commercial/cash-cut?${toQuery(params)}`)
}

// F4 4.1: members of the gym's previous system, migrated one by one as they renew.
export type LegacyView = 'due' | 'pending' | 'expired' | 'migrated' | 'dismissed'

export interface LegacyMember {
  id: string
  name: string
  lastName: string
  phone: string
  email: string
  planName: string
  expiresAt: string
  notes: string
  status: 'pending' | 'migrated' | 'dismissed'
  gymId: string
  gymName: string
  closedAt: string | null
}

export interface LegacyCounts {
  pending: number
  due: number
  expired: number
  migrated: number
  dismissed: number
  total: number
}

export interface LegacyImportRow {
  line: number
  name: string
  lastName?: string
  phone?: string
  email?: string
  planName?: string
  expiresAt: string
  gym?: string
  notes?: string
}

export interface LegacyImportResult {
  dryRun: boolean
  importBatchId?: string
  summary: { total: number; valid: number; rejected: number; expired: number }
  rejected: { line: number; errors: string[] }[]
}

export function importLegacyMembers(rows: LegacyImportRow[], dryRun: boolean, gymId?: string) {
  return apiClient<LegacyImportResult>('/legacy-members/import', { method: 'POST', body: JSON.stringify({ rows, dryRun, ...(gymId ? { gymId } : {}) }) })
}

export function getLegacyMembers(view: LegacyView, q: string, page = 1) {
  const params = new URLSearchParams({ view, page: String(page) })
  if (q.trim()) params.set('q', q.trim())
  return apiClient<{ items: LegacyMember[]; total: number; page: number; pageSize: number; counts: LegacyCounts }>(`/legacy-members?${params}`)
}

export function dismissLegacyMember(id: string) {
  return apiClient<{ member: LegacyMember }>(`/legacy-members/${id}/dismiss`, { method: 'POST' })
}

export function restoreLegacyMember(id: string) {
  return apiClient<{ member: LegacyMember }>(`/legacy-members/${id}/restore`, { method: 'POST' })
}

// F4 4.2: the gym's data as a CSV file (owner and managers). Saves it in the browser and says how many rows it had.
export type ExportDataset = 'socios' | 'pagos' | 'ventas' | 'inventario' | 'movimientos'

export async function downloadExport(dataset: ExportDataset, range: { from?: string; to?: string } = {}) {
  const params = new URLSearchParams()
  if (range.from) params.set('from', range.from)
  if (range.to) params.set('to', range.to)
  const headers = new Headers()
  const token = localStorage.getItem('token')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const activeGymId = getActiveGymId()
  if (activeGymId && activeGymId !== ALL_GYMS) headers.set('X-Gym-Id', activeGymId)
  const response = await fetch(`${API_BASE_URL}/exports/${dataset}${params.size ? `?${params}` : ''}`, { headers })
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as ApiErrorPayload
    if (response.status === 401) clearStoredSession()
    throw new ApiError(data.error || data.message || 'No se pudo exportar.', data, response.status)
  }
  const blob = await response.blob()
  const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? `${dataset}.csv`
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
  return { filename, rows: Number(response.headers.get('X-Export-Rows') ?? 0), truncated: response.headers.get('X-Export-Truncated') === '1' }
}
