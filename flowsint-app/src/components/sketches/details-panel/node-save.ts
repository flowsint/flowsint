import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/api/query-keys'
import type { GraphNode } from '@/types'

export interface NodeSave {
  investigationId: string | undefined
  sketchId: string
  removed: string[]
  body: { nodeId: string; updates: Partial<GraphNode> }
}

export function applyNodeSave(
  { investigationId, sketchId, body, removed }: NodeSave,
  activeSketchId: string | undefined,
  updateNode: (id: string, updates: Partial<GraphNode>) => void,
  client: QueryClient
) {
  if (sketchId === activeSketchId) {
    const { nodeProperties } = body.updates
    updateNode(body.nodeId, {
      ...body.updates,
      ...(nodeProperties && {
        nodeProperties: Object.fromEntries(
          Object.entries(nodeProperties).filter(([key]) => !removed.includes(key))
        ) as typeof nodeProperties
      })
    })
  }
  client.invalidateQueries({ queryKey: queryKeys.sketches.detail(sketchId) })
  if (investigationId) {
    client.invalidateQueries({ queryKey: queryKeys.sketches.graph(investigationId, sketchId) })
    client.invalidateQueries({
      queryKey: ['investigations', investigationId, 'graph', sketchId],
      refetchType: 'none'
    })
  }
}

export function createPendingSave() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: (() => void) | undefined

  function cancel() {
    clearTimeout(timer)
    timer = undefined
    pending = undefined
  }

  function flush() {
    const save = pending
    cancel()
    save?.()
  }

  return {
    cancel,
    flush,
    schedule(save: () => void) {
      cancel()
      pending = save
      timer = setTimeout(flush, 800)
    }
  }
}
