import { QueryClient } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { applyNodeSave, createPendingSave } from './node-save'

const save = {
  removed: [],
  investigationId: 'case',
  sketchId: 'original',
  body: { nodeId: 'A', updates: { nodeSize: 10 } }
}

it('applies a completed edit to the submitted node', () => {
  const update = vi.fn()
  applyNodeSave(save, 'original', update, new QueryClient())
  expect(update).toHaveBeenCalledWith('A', save.body.updates)
})

it('does not restore removed properties after a save completes', () => {
  const update = vi.fn()
  const saveWithRemoval = {
    ...save,
    removed: ['obsolete'],
    body: { nodeId: 'A', updates: { nodeProperties: { kept: 'yes', obsolete: null } } }
  }
  applyNodeSave(saveWithRemoval, 'original', update, new QueryClient())
  expect(update).toHaveBeenCalledWith('A', { nodeProperties: { kept: 'yes' } })
})

it('invalidates only the saved sketch after navigation', () => {
  const client = new QueryClient()
  const update = vi.fn()
  const keys = [
    ['sketches', 'original'],
    ['case', 'graph', 'original'],
    ['investigations', 'case', 'graph', 'original', 'data'],
    ['investigations', 'case', 'graph', 'other', 'data']
  ]
  for (const key of keys) client.setQueryData(key, {})
  applyNodeSave(save, 'other', update, client)
  expect(update).not.toHaveBeenCalled()
  expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    true,
    true,
    false
  ])
  client.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

it('flushes the latest note before another selection starts its own timer', () => {
  vi.useFakeTimers()
  const pending = createPendingSave()
  const save = vi.fn()
  pending.schedule(() => save('A draft'))
  pending.schedule(() => save('A final'))
  pending.flush()
  pending.schedule(() => save('B'))
  expect(save.mock.calls).toEqual([['A final']])
  vi.advanceTimersByTime(800)
  expect(save.mock.calls).toEqual([['A final'], ['B']])
})

it('does not replay a stale snapshot after an immediate save', () => {
  vi.useFakeTimers()
  const pending = createPendingSave()
  const stale = vi.fn()
  pending.schedule(stale)
  pending.cancel()
  pending.flush()
  vi.runAllTimers()
  expect(stale).not.toHaveBeenCalled()
})
