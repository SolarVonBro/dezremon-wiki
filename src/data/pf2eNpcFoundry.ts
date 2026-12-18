// Website-side Foundry PF2e 6.12.4 Actor JSON exporter + Custom Foundry Compendium Snapshot storage.
// Strictly admin-only (used inside ToolsPf2eNpcView & Pf2eNpcAgentModal).
import type { Pf2eNpc } from '../model/pf2eNpc'
import { compilePf2eNpcToFoundryActor } from '../../foundry-module/dezremon-wiki-sync/scripts/pf2e-npc-import.mjs'
import type { Pf2eGlossaryAbility, Pf2eGlossaryEffect } from './pf2eNpcCatalog'

export interface CustomFoundryPackSnapshot {
  format: 'dezremon-foundry-pf2e-packs'
  version: number
  pf2eVersion: string
  worldTitle?: string
  exportedAt: string
  packs: Array<{ id: string; label: string; package?: string }>
  counts: { abilities: number; spells: number; equipment: number; effects: number }
  abilities: Array<Pf2eGlossaryAbility & { source: 'glossary' | 'family' | 'actions' | 'custom' }>
  spells: Array<{ uuid: string; id: string; pack: string; slug: string; nameRu: string; nameEn: string; rank: number; traditions: string[]; traits: string[] }>
  equipment: Array<{ uuid: string; id: string; pack: string; slug: string; nameRu: string; nameEn: string; itemType: string; level: number; traits: string[] }>
  effects: Pf2eGlossaryEffect[]
}

const SNAPSHOT_KEY = 'dw.pf2eNpc.customFoundryPacks.v1'

export function loadCustomFoundrySnapshot(): CustomFoundryPackSnapshot | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || 'null')
    if (raw && raw.format === 'dezremon-foundry-pf2e-packs') return raw as CustomFoundryPackSnapshot
  } catch { /* ignore */ }
  return null
}

export function saveCustomFoundrySnapshot(raw: unknown): CustomFoundryPackSnapshot {
  if (!raw || typeof raw !== 'object' || (raw as any).format !== 'dezremon-foundry-pf2e-packs') {
    throw new Error('Неверный формат файла. Выгрузите слепок через модуль dezremon-wiki-sync в Foundry («Слепок паков PF2e»).')
  }
  const snap = raw as CustomFoundryPackSnapshot
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snap))
  } catch {
    throw new Error('Файл слепка слишком большой для localStorage браузера.')
  }
  return snap
}

export function clearCustomFoundrySnapshot(): void {
  try { localStorage.removeItem(SNAPSHOT_KEY) } catch { /* ignore */ }
}

/** Exports a Dezremon Wiki Pf2eNpc to a valid Foundry VTT v12 (`pf2e 6.12.4`) Actor JSON object. */
export async function buildFoundryActorExportJson(npc: Pf2eNpc): Promise<Record<string, any>> {
  const { actorData } = await compilePf2eNpcToFoundryActor(npc, {})
  return actorData
}
