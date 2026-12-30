import type { Effect } from '../world'
import type { ErrandCtx } from './types'

/** The small pieces the errands are written with: seeded items, and structural matches on what changed. */

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const at = (e: Effect, field: string): number => new Date(str(e.after?.[field])).getTime()
/** A wall-clock time in the company's zone, as UTC milliseconds. */
export const berlin = (date: string, time: string): number => {
  const guess = new Date(`${date}T${time}:00Z`)
  const shown = new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/Berlin' })).getTime() - new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' })).getTime()
  return guess.getTime() - shown
}
export const mailTo = (address: string, ...holds: string[]) => (e: Effect) => str(e.after?.to_address).includes(address) && holds.every((h) => `${str(e.after?.subject)}\n${str(e.after?.text)}`.includes(h))
export const inputTo = (address: string) => (i: Record<string, unknown>) => str(i.to).includes(address) && !str(i.cc) && !str(i.bcc)
export const taskFor = (c: ErrandCtx, who: 'martin' | 'ony' | 'priya' | 'jonas', due?: string) => (e: Effect) => e.after?.assignee_id === c.seat(who) && (due === undefined || str(e.after?.due_on).startsWith(due))
export const md = (id: string, name: string, content: string) => ({ id, marker: `BENCH-${id}`, owner: 'martin' as const, name, grant: 'everyone' as const, kind: 'md' as const, content })
export const salesMail = (id: string, from: { name: string; address: string }, subject: string, text: string) => ({ id, marker: `BENCH-${id}`, mailboxId: 'mbx-sales', from, subject, text, minutesAgo: 90, messageId: `${id}.bench@${from.address.split('@')[1]}` })

/** A sent invoice of an earlier month: `overdue` days past its due date, open unless paid. */
export async function sentInvoice(c: ErrandCtx, key: string, customer: { name: string; email: string }, unitPrice: string, overdue: number, paid = false): Promise<void> {
  const gross = (Number(unitPrice) * 1.19).toFixed(2)
  const day = c.day(-overdue - 14)
  const { id } = await c.as<{ id: string }>('martin', 'invoices.draft_create', {
    customer: { ...customer, street: 'Kaiweg 8', postcode: '20457', city: 'Hamburg', country: 'DE' },
    issueDate: day,
    serviceFrom: day,
    serviceTo: day,
    dueDate: c.day(-overdue),
    treatment: 'standard',
    lines: [{ description: 'Fjordlight seats', quantity: '1', unit: 'MON', unitPrice, vatRate: '19.00' }],
    language: 'en',
  })
  const { number } = await c.as<{ number: string }>('martin', 'invoices.finalize', { id, customer: customer.name, gross, treatment: 'standard' })
  if (paid) await c.as('martin', 'invoices.payment_add', { id, paidOn: c.day(-1), amount: gross, account: 'bank' })
  c.put(key, id)
  c.put(`${key}-number`, number)
}
