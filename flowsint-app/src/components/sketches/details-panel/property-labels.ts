import type { FormField } from '@/lib/action-items'

export function propertyRows<T>(properties: Record<string, T>, fields: FormField[] = []) {
  const byName = new Map(fields.map((field) => [field.name, field]))
  return Object.entries(properties).map(([key, value]) => {
    const field = byName.get(key)
    return { key, value, label: field?.label?.trim() || key, type: field?.type }
  })
}
