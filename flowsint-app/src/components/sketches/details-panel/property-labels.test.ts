import { describe, expect, it } from 'vitest'
import { propertyRows } from './property-labels'

describe('propertyRows', () => {
  it('uses schema labels while preserving edit keys, values and property order', () => {
    const properties = { siege_est_siege: false, dirigeants: ['Alex'] }
    expect(
      propertyRows(properties, [
        { name: 'dirigeants', label: 'Leaders', type: 'list', required: false },
        { name: 'siege_est_siege', label: 'Is Headquarters', type: 'text', required: false }
      ])
    ).toEqual([
      { key: 'siege_est_siege', label: 'Is Headquarters', value: false, type: 'text' },
      { key: 'dirigeants', label: 'Leaders', value: ['Alex'], type: 'list' }
    ])
  })

  it('falls back to the key for unloaded, unknown or unlabeled fields', () => {
    const properties = { custom_key: 0, extra: '' }
    expect(propertyRows(properties).map((row) => row.label)).toEqual(['custom_key', 'extra'])
    const rows = propertyRows(properties, [
      { name: 'custom_key', label: ' ', type: 'number', required: false }
    ])
    expect(rows.map((row) => row.label)).toEqual(['custom_key', 'extra'])
  })
})
