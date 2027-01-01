'use client'

import type React from 'react'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from '@/components/ui/popover'
import { memo, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { cn } from '@/lib/utils'
import { findActionItemByKey } from '@/lib/action-items'
import { propertyRows } from './property-labels'
import { Link2, MousePointer, ArrowDownLeft, X } from 'lucide-react'
import { EnrichButton } from '../enrich-button'
import NodeActions from '../graph/node/actions/node-actions'
import { useParams } from '@tanstack/react-router'
import { usePermissions } from '@/hooks/use-can'
import { useGraphStore } from '@/stores/graph-store'
import { useIcon } from '@/hooks/use-icon'
import { useActionItems } from '@/hooks/use-action-items'
import { Switch } from '@/components/ui/switch'
import type { GraphNode, NodeProperties, NodeMetadata, NodeShape } from '@/types'
import { sketchService } from '@/api/sketch-service'
import { toast } from 'sonner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/api/query-keys'
import IconPicker from '@/components/shared/icon-picker'
import Relationships from './relationships'
import NeighborsGraph from './neighbors'
import { Circle, Square, Triangle, Hexagon } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { propertyKeyError, removalPatch } from '@/lib/node-properties'
import { AddProperty, CollapsibleSection, PropertyInput, PropertyRow } from './property-rows'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { TagsInput } from '@/components/ui/tags-input'
import { MinimalTiptapEditor } from '@/components/analyses/editor/minimal-tiptap'
import type { Content } from '@tiptap/react'

// ── Types ──────────────────────────────────────────────────────────────────────

type FormData = {
  nodeLabel: string
  nodeColor: string | null
  nodeIcon: string | null
  nodeImage: string | null
  nodeFlag: string | null
  nodeShape: string | null
  nodeSize: number | null
  nodeProperties: NodeProperties
  nodeMetadata: NodeMetadata
  notes: string
}

// ── Constants ─────────────────────────────────────────────────────────────────

const COLORS = [
  { name: 'default', value: null },
  { name: 'red', value: '#ef4444' },
  { name: 'orange', value: '#f97316' },
  { name: 'yellow', value: '#eab308' },
  { name: 'green', value: '#22c55e' },
  { name: 'blue', value: '#3b82f6' },
  { name: 'purple', value: '#a855f7' },
  { name: 'pink', value: '#ec4899' }
]

const NODE_SHAPES = {
  circle: Circle,
  square: Square,
  hexagon: Hexagon,
  triangle: Triangle
} satisfies Record<NodeShape, React.ComponentType<{ size?: number; className?: string }>>

// ── Helpers ───────────────────────────────────────────────────────────────────

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const formatDate = (value: unknown): string => {
  if (!value) return '—'
  try {
    return new Date(value as string).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return String(value)
  }
}

const EMPTY_FORM_DATA: FormData = {
  nodeLabel: '',
  nodeColor: null,
  nodeIcon: null,
  nodeImage: null,
  nodeFlag: null,
  nodeShape: null,
  nodeSize: 0,
  nodeProperties: {},
  nodeMetadata: {},
  notes: ''
}

const buildFormData = (node: GraphNode | null | undefined): FormData => {
  if (!node) return EMPTY_FORM_DATA
  const {
    nodeLabel,
    nodeImage,
    nodeIcon,
    nodeFlag,
    nodeColor,
    nodeShape,
    nodeMetadata,
    nodeProperties,
    nodeSize
  } = node
  return {
    nodeLabel: nodeLabel || '',
    nodeProperties: nodeProperties || {},
    nodeMetadata: nodeMetadata || {},
    nodeColor,
    nodeIcon,
    nodeImage,
    nodeFlag,
    nodeShape,
    nodeSize,
    notes: (nodeMetadata?.notes as string) || ''
  }
}

// ── Sub-components ────────────────────────────────────────────────────────────

function TitleInput({ value, onChange }: { value: string; onChange: (val: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  // Adjusted during render rather than in an effect.
  const [prevValue, setPrevValue] = useState(value)
  if (value !== prevValue) {
    setPrevValue(value)
    setDraft(value)
  }

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  const commit = useCallback(() => {
    setEditing(false)
    if (draft !== value) onChange(draft)
  }, [draft, value, onChange])

  if (!editing) {
    return (
      <button onClick={() => setEditing(true)} className="min-w-0 flex-1 text-left">
        <span className="block text-lg leading-tight font-semibold [overflow-wrap:anywhere]">
          {value || <span className="text-muted-foreground/40">Untitled</span>}
        </span>
      </button>
    )
  }

  return (
    <input
      ref={inputRef}
      type="text"
      className="min-w-0 w-full bg-transparent text-[17px] leading-tight font-semibold outline-none placeholder:text-muted-foreground/40"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') {
          setDraft(value)
          setEditing(false)
        }
      }}
      placeholder="Untitled"
    />
  )
}

const StatusCodeBadge = memo(({ statusCode }: { statusCode: number }) => {
  const category = Math.floor(statusCode / 100)
  const colors: Record<number, string> = {
    1: 'text-blue-600',
    2: 'text-green-600',
    3: 'text-purple-600',
    4: 'text-orange-600',
    5: 'text-red-600'
  }
  return <span className={cn('font-medium', colors[category])}>{statusCode}</span>
})
StatusCodeBadge.displayName = 'StatusCodeBadge'

// ── Main Component ────────────────────────────────────────────────────────────

const DetailsPanel = memo(() => {
  const { id: sketchId } = useParams({ strict: false })
  const { canEdit } = usePermissions()
  const nodesLength = useGraphStore((s) => s.nodesLength)
  const node = useGraphStore((s) => s.getCurrentNode())
  const updateNode = useGraphStore((s) => s.updateNode)
  const [openIconPicker, setOpenIconPicker] = useState(false)

  const { actionItems } = useActionItems()
  const currentNodeType = findActionItemByKey(node!.nodeType, actionItems)

  // Lazy initializers derive from `node` directly so the panel is
  // populated on mount too, not just on later node switches (see the
  // render-time sync below, which only fires on a node *change*).
  const [formData, setFormData] = useState<FormData>(() => buildFormData(node))
  const [nodeSize, setNodeSize] = useState<number>(() => node?.nodeSize ?? 0)

  // Refs to always read latest values without stale closures. Handlers below
  // also write these synchronously so a value is available immediately
  // within the same call (before the next render); this effect is the
  // general-purpose fallback that keeps them in sync for every path that
  // updates the state, including the node-sync block below, which cannot
  // write refs directly since it runs during render.
  const formDataRef = useRef(formData)
  const nodeSizeRef = useRef(nodeSize)
  useLayoutEffect(() => {
    formDataRef.current = formData
    nodeSizeRef.current = nodeSize
  })

  const setCurrentNodeId = useGraphStore((s) => s.setCurrentNodeId)
  const edges = useGraphStore((s) => s.edges)
  const relations = edges.filter((e) => e.source === node?.id || e.target === node?.id)
  const neighborCount = new Set(relations.map((e) => (e.source === node?.id ? e.target : e.source)))
    .size
  const IconComponent = useIcon(node?.nodeType as string, {
    nodeColor: node?.nodeColor,
    nodeIcon: node?.nodeIcon,
    nodeImage: node?.nodeImage,
    nodeShape: node?.nodeShape
  })

  // Sync form when selected node changes — adjusted during render rather
  // than in an effect.
  const [prevNode, setPrevNode] = useState(node)
  if (node !== prevNode) {
    setPrevNode(node)
    if (node) {
      setFormData(buildFormData(node))
      setNodeSize(node.nodeSize ?? 0)
    }
  }

  const queryClient = useQueryClient()

  const updateNodeMutation = useMutation({
    mutationFn: async ({
      sketchId,
      body
    }: {
      sketchId: string
      body: { nodeId: string; updates: Partial<GraphNode> }
      removed: string[]
    }) => sketchService.updateNode(sketchId, JSON.stringify(body)),
    onSuccess: (result, variables) => {
      if (result.status === 'node updated' && node) {
        const { nodeProperties } = variables.body.updates
        updateNode(node.id, {
          ...variables.body.updates,
          ...(nodeProperties && {
            nodeProperties: Object.fromEntries(
              Object.entries(nodeProperties).filter(([key]) => !variables.removed.includes(key))
            ) as NodeProperties
          })
        })
        if (sketchId) {
          queryClient.invalidateQueries({ queryKey: queryKeys.sketches.detail(sketchId) })
          queryClient.invalidateQueries({ queryKey: queryKeys.sketches.graph(sketchId, sketchId) })
        }
      } else {
        toast.error('Failed to update')
      }
    },
    onError: () => toast.error('Failed to save')
  })

  const saveState = useCallback(
    (fd: FormData, ns: number, removed: Record<string, unknown> = {}) => {
      if (!node || !sketchId) return
      const { notes, ...rest } = fd
      updateNodeMutation.mutate({
        sketchId,
        removed: Object.keys(removed),
        body: {
          nodeId: node.id,
          updates: {
            ...rest,
            nodeProperties: { ...rest.nodeProperties, ...removed } as NodeProperties,
            nodeSize: ns,
            nodeType: node.nodeType,
            nodeMetadata: { ...rest.nodeMetadata, notes }
          } as Partial<GraphNode>
        }
      })
    },
    [node, sketchId, updateNodeMutation]
  )

  // Debounced save (for notes and slider)
  const pendingSaveRef = useRef<{ fd: FormData; ns: number } | null>(null)
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null)

  const scheduleSave = useCallback(
    (fd: FormData, ns: number) => {
      pendingSaveRef.current = { fd, ns }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        if (pendingSaveRef.current) {
          saveState(pendingSaveRef.current.fd, pendingSaveRef.current.ns)
          pendingSaveRef.current = null
        }
      }, 800)
    },
    [saveState]
  )

  // Handlers — all use refs to avoid stale closures

  const handleLabelCommit = useCallback(
    (label: string) => {
      const newFd = { ...formDataRef.current, nodeLabel: label }
      formDataRef.current = newFd
      setFormData(newFd)
      saveState(newFd, nodeSizeRef.current)
    },
    [saveState, setFormData]
  )

  const handleChange = useCallback(
    <K extends keyof FormData>(key: K, value: FormData[K]) => {
      const newFd = { ...formDataRef.current, [key]: value }
      formDataRef.current = newFd
      setFormData(newFd)
      saveState(newFd, nodeSizeRef.current)
    },
    [saveState, setFormData]
  )

  const handlePropertyBlur = useCallback(
    (key: string, value: string | string[] | boolean) => {
      const newFd = {
        ...formDataRef.current,
        nodeProperties: { ...formDataRef.current.nodeProperties, [key]: value }
      }
      formDataRef.current = newFd
      setFormData(newFd)
      saveState(newFd, nodeSizeRef.current)
    },
    [saveState]
  )

  // Fields declared by the type are part of its schema: only the others can be renamed or removed
  const isCustomProperty = (key: string) =>
    !!currentNodeType && key !== 'nodeLabel' && !currentNodeType.fields.some((f) => f.name === key)

  const saveProperties = (
    nodeProperties: NodeProperties,
    removed: Record<string, unknown> = {}
  ) => {
    // A pending debounced save holds the old properties and would bring a removed one back
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    pendingSaveRef.current = null
    const newFd = { ...formDataRef.current, nodeProperties }
    formDataRef.current = newFd
    setFormData(newFd)
    saveState(newFd, nodeSizeRef.current, removed)
  }

  const isValidName = (name: string) => {
    const error = propertyKeyError(name, Object.keys(formDataRef.current.nodeProperties))
    if (error) toast.error(error)
    return !error
  }

  const addProperty = (name: string, value: string) => {
    if (!isValidName(name)) return false
    // Empty values are dropped when the graph is read back
    if (!value) {
      toast.error('Property value is required')
      return false
    }
    saveProperties({ ...formDataRef.current.nodeProperties, [name]: value } as NodeProperties)
    return true
  }

  const removeProperty = (key: string) => {
    const properties: Record<string, unknown> = { ...formDataRef.current.nodeProperties }
    const removed = { [key]: removalPatch(properties[key]) }
    delete properties[key]
    saveProperties(properties as NodeProperties, removed)
  }

  const renameProperty = (key: string, name: string) => {
    if (name === key) return true
    if (!isValidName(name)) return false
    const properties: Record<string, unknown> = { ...formDataRef.current.nodeProperties }
    const removed = { [key]: removalPatch(properties[key]) }
    properties[name] = properties[key]
    delete properties[key]
    saveProperties(properties as NodeProperties, removed)
    return true
  }

  const handleSizeChange = useCallback(
    (val: number) => {
      nodeSizeRef.current = val
      setNodeSize(val)
      scheduleSave(formDataRef.current, val)
    },
    [scheduleSave]
  )

  const handleNotesChange = useCallback(
    (val: Content) => {
      const notes = val as string
      const newFd = { ...formDataRef.current, notes }
      formDataRef.current = newFd
      setFormData(newFd)
      scheduleSave(newFd, nodeSizeRef.current)
    },
    [scheduleSave, setFormData]
  )

  const handleIconSelect = useCallback(
    (_iconType: string, iconName: string | null) => {
      const newFd = { ...formDataRef.current, nodeIcon: iconName }
      formDataRef.current = newFd
      setFormData(newFd)
      saveState(newFd, nodeSizeRef.current)
    },
    [saveState, setFormData]
  )

  const copyField = (value: any): string | undefined => {
    if (typeof value === 'string') return value
    else if (Array.isArray(value) && value.length > 0) return value.join(',')
    else return undefined
  }

  // ── Empty state ─────────────────────────────────────────────────────────────

  if (!node) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8">
        <MousePointer className="h-5 w-5 text-muted-foreground/40 mb-3" />
        <p className="text-[13px] text-muted-foreground/60">Select a node</p>
      </div>
    )
  }

  const propertiesFields = propertyRows(formData.nodeProperties, currentNodeType?.fields)
  const metadataFields = Object.entries(formData.nodeMetadata).filter(([key]) => key !== 'notes')

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Hero */}
      <div className="flex shrink-0 items-center gap-3 px-3 pt-4 pb-5">
        <button
          onClick={() => setOpenIconPicker(true)}
          disabled={!canEdit}
          aria-label="Change icon"
          className="flex size-11 shrink-0 items-center justify-center transition-opacity enabled:hover:opacity-80"
        >
          {IconComponent({ size: 36 })}
        </button>
        <div className="min-w-0 flex-1">
          {canEdit ? (
            <TitleInput value={formData.nodeLabel} onChange={handleLabelCommit} />
          ) : (
            <span className="block text-[17px] leading-tight font-semibold [overflow-wrap:anywhere]">
              {formData.nodeLabel}
            </span>
          )}
          <p className="mt-0.5 text-[13px] text-muted-foreground">{node.nodeType}</p>
        </div>
        <div className="-mt-2 flex shrink-0 items-center self-start">
          <NodeActions node={node} />
          <Button
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            aria-label="Close"
            onClick={() => setCurrentNodeId(null)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Enrich CTA */}
      {canEdit && (
        <div className="shrink-0 px-3 pb-3">
          <EnrichButton values={[node.id]} type={node.nodeType} />
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
        <CollapsibleSection label="Properties" defaultOpen>
          {propertiesFields.length > 0 ? (
            propertiesFields.map(({ key, value, label, type }) => (
              <PropertyRow
                key={key}
                label={label}
                copyValue={copyField(value)}
                onRename={
                  // Event handlers only: the refs are never read during render
                  // eslint-disable-next-line react-hooks/refs
                  canEdit && isCustomProperty(key) ? (name) => renameProperty(key, name) : undefined
                }
                // Event handlers only: the refs are never read during render
                // eslint-disable-next-line react-hooks/refs
                onRemove={canEdit && isCustomProperty(key) ? () => removeProperty(key) : undefined}
              >
                {typeof value === 'boolean' ? (
                  canEdit ? (
                    <Switch
                      checked={value}
                      // handlePropertyBlur reads formDataRef.current, but only ever runs
                      // from this onCheckedChange callback (a real event handler) — never
                      // during render. The lint rule can't see that from here.
                      // eslint-disable-next-line react-hooks/refs
                      onCheckedChange={(checked) => handlePropertyBlur(key, checked)}
                      className="scale-75"
                    />
                  ) : (
                    <span className="text-muted-foreground">{value ? 'Yes' : 'No'}</span>
                  )
                ) : typeof value === 'number' ? (
                  <StatusCodeBadge statusCode={value} />
                ) : typeof value === 'string' && value.startsWith('https://') ? (
                  <a
                    href={value}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
                  >
                    <Link2 className="size-3 shrink-0" />
                    <span className="truncate">{new URL(value).hostname}</span>
                  </a>
                ) : value && typeof value === 'object' && value.constructor === Object ? (
                  <PopoverProperty label={label} property={value as object} />
                ) : type === 'list' ? (
                  canEdit ? (
                    <TagsInput
                      value={(value as string[] | undefined) || []}
                      onChange={(tags) => handlePropertyBlur(key, tags)}
                      orientation="vertical"
                      placeholder={
                        (value as string[] | undefined)?.length === 0
                          ? 'Empty'
                          : `Enter ${label.toLowerCase()}`
                      }
                    />
                  ) : (
                    <span className="text-muted-foreground truncate">
                      {Array.isArray(value) ? value.join(', ') : formatValue(value)}
                    </span>
                  )
                ) : canEdit ? (
                  <PropertyInput
                    value={String(value || '')}
                    onBlur={(val) => handlePropertyBlur(key, val)}
                  />
                ) : (
                  <span className="text-muted-foreground truncate">{formatValue(value)}</span>
                )}
              </PropertyRow>
            ))
          ) : (
            <p className="px-3 py-2 text-sm text-muted-foreground/40">No properties</p>
          )}
          {canEdit && <AddProperty key={node.id} onAdd={addProperty} />}
        </CollapsibleSection>

        <CollapsibleSection label="Neighbors" count={neighborCount} defaultOpen>
          <div className="-my-1.5 h-80 overflow-hidden">
            <NeighborsGraph
              sketchId={sketchId as string}
              currentNode={node}
              nodeLength={nodesLength}
            />
          </div>
        </CollapsibleSection>

        <CollapsibleSection label="Relations" count={relations.length} defaultOpen>
          <div className="max-h-80 overflow-y-auto p-3">
            <Relationships
              sketchId={sketchId as string}
              nodeId={node.id}
              nodeLength={nodesLength}
            />
          </div>
        </CollapsibleSection>

        {canEdit && (
          <CollapsibleSection label="Style">
            <PropertyRow label={`Size (${nodeSize})`}>
              <Slider
                value={[nodeSize]}
                onValueChange={([val]) => handleSizeChange(val)}
                min={0}
                max={100}
                step={1}
              />
            </PropertyRow>

            <PropertyRow label="Color">
              <div className="flex items-center gap-1.5 flex-wrap">
                {COLORS.map((color) => (
                  <button
                    key={color.name}
                    onClick={() => handleChange('nodeColor', color.value)}
                    className={cn(
                      'w-4 h-4 rounded-full transition-all',
                      color.value ? '' : 'bg-muted-foreground/20',
                      formData.nodeColor === color.value &&
                        'ring-1 ring-offset-1 ring-offset-background ring-foreground/40'
                    )}
                    style={color.value ? { backgroundColor: color.value } : undefined}
                  />
                ))}
              </div>
            </PropertyRow>

            <PropertyRow label="Shape">
              <ToggleGroup
                onValueChange={(value) => handleChange('nodeShape', value || null)}
                type="single"
                size="sm"
                defaultValue={node.nodeShape || 'circle'}
                variant="outline"
                className="shadow-none!"
              >
                {(
                  Object.entries(NODE_SHAPES) as [NodeShape, (typeof NODE_SHAPES)[NodeShape]][]
                ).map(([shape, Icon]) => (
                  <ToggleGroupItem key={shape} value={shape} aria-label={shape}>
                    <Icon size={14} />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </PropertyRow>

            <PropertyRow label="Icon">
              <button
                onClick={() => setOpenIconPicker(true)}
                className="text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                {formData.nodeIcon || 'Default'}
              </button>
            </PropertyRow>

            <PropertyRow label="Image">
              <PropertyInput
                value={formData.nodeImage || ''}
                placeholder="URL..."
                onBlur={(val) => {
                  const newFd = { ...formDataRef.current, nodeImage: val || null }
                  formDataRef.current = newFd
                  setFormData(newFd)
                  saveState(newFd, nodeSizeRef.current)
                }}
              />
            </PropertyRow>
          </CollapsibleSection>
        )}

        <CollapsibleSection label="Notes">
          <div className="min-h-[120px]">
            <MinimalTiptapEditor
              value={formData.notes}
              onChange={canEdit ? handleNotesChange : undefined}
              output="html"
              placeholder={canEdit ? 'Write something...' : ''}
              showToolbar={false}
              editorContentClassName="px-3 py-3 !max-w-none prose-sm"
              immediatelyRender={false}
              editable={canEdit}
            />
          </div>
        </CollapsibleSection>

        {metadataFields.length > 0 && (
          <CollapsibleSection label="Metadata">
            {metadataFields.map(([key, value]) => (
              <PropertyRow
                key={key}
                label={key}
                copyValue={typeof value === 'string' ? value : undefined}
              >
                <span className="text-muted-foreground truncate">
                  {key.includes('_at') || key.includes('date')
                    ? formatDate(value)
                    : formatValue(value)}
                </span>
              </PropertyRow>
            ))}
          </CollapsibleSection>
        )}
      </div>

      <IconPicker
        // @ts-expect-error handleIconSelect takes a plain string, IconPicker expects a Lucide icon name
        onIconChange={handleIconSelect}
        open={openIconPicker}
        setOpen={setOpenIconPicker}
        iconType={null}
      />
    </div>
  )
})

DetailsPanel.displayName = 'DetailsPanel'

export default DetailsPanel
export { StatusCodeBadge }

export const PopoverProperty = ({ label, property }: { label: string; property: object }) => {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="h-6 flex items-end text-xs cursor-pointer">
          <ArrowDownLeft className="h-3 w-3 opacity-60" />{' '}
          <span className="underline">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="mr-4">
        <PopoverHeader>
          <PopoverTitle>{label}</PopoverTitle>
          {Object.entries(property).map(([key, value]) => (
            <div key={key}>
              {key} : {JSON.stringify(value)}
            </div>
          ))}
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  )
}
