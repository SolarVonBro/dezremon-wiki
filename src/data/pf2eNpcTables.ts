// Official Pathfinder 2e Remaster (GM Core — Building Creatures) scaling tables for levels -1..25.
// Matches Foundry VTT PF2e & PF2e Workbench «Бросок за NPC».
import type { Pf2eNpc } from '@/model/pf2eNpc'

export type StatTier = 'extreme' | 'high' | 'moderate' | 'low' | 'terrible' | 'abysmal'
export type StatRating = StatTier | 'above' | 'below'

export interface NumericTierRow {
  level: number
  extreme?: number
  high?: number
  moderate?: number
  low?: number
  terrible?: number
  abysmal?: number
}

export interface HpTierRow {
  level: number
  high: [number, number]
  moderate: [number, number]
  low: [number, number]
}

export interface DamageCell {
  formula: string
  avg: number
}

export interface StrikeDamageRow {
  level: number
  extreme: DamageCell
  high: DamageCell
  moderate: DamageCell
  low: DamageCell
}

export interface AreaDamageRow {
  level: number
  limited: DamageCell
  unlimited: DamageCell
}

export interface MinMaxRow {
  level: number
  min: number
  max: number
}

export type NumericTableKey =
  | 'strikeAttack'
  | 'armorClass'
  | 'savingThrow'
  | 'spellAttack'
  | 'difficultyClass'
  | 'perception'
  | 'abilityScore'
  | 'skill'

export type TableKey =
  | NumericTableKey
  | 'strikeDamage'
  | 'hitPoints'
  | 'areaDamage'
  | 'resistance'
  | 'weakness'

export interface TableMeta {
  key: TableKey
  label: string
  short: string
  signed?: boolean
  kind: 'numeric' | 'hp' | 'damage' | 'area' | 'minmax'
}

export const GM_CORE_TABLE_LIST: TableMeta[] = [
  { key: 'strikeAttack', label: 'Удары (атака)', short: 'Удары', signed: true, kind: 'numeric' },
  { key: 'strikeDamage', label: 'Урон ударов', short: 'Урон', kind: 'damage' },
  { key: 'armorClass', label: 'Класс брони (КБ)', short: 'Класс брони', kind: 'numeric' },
  { key: 'savingThrow', label: 'Спасброски', short: 'Спасброски', signed: true, kind: 'numeric' },
  { key: 'hitPoints', label: 'Очки здоровья (ХП)', short: 'Очки здоровья', kind: 'hp' },
  { key: 'spellAttack', label: 'Атака заклинанием', short: 'Заклинание', signed: true, kind: 'numeric' },
  { key: 'difficultyClass', label: 'КС (заклинаний / умений)', short: 'КС', kind: 'numeric' },
  { key: 'areaDamage', label: 'Урон по области', short: 'Урон по области', kind: 'area' },
  { key: 'perception', label: 'Восприятие', short: 'Восприятие', signed: true, kind: 'numeric' },
  { key: 'abilityScore', label: 'Значения характеристик', short: 'Характеристики', signed: true, kind: 'numeric' },
  { key: 'skill', label: 'Навыки', short: 'Навыки', signed: true, kind: 'numeric' },
  { key: 'resistance', label: 'Устойчивость', short: 'Устойчивость', kind: 'minmax' },
  { key: 'weakness', label: 'Уязвимость', short: 'Уязвимость', kind: 'minmax' },
]

export const TIER_LABELS: Record<StatRating, { label: string; short: string; tone: string }> = {
  above: { label: 'Выше Экстр.', short: 'Выше!', tone: 'danger' },
  extreme: { label: 'Экстрем.', short: 'Экстр.', tone: 'extreme' },
  high: { label: 'Высокий', short: 'Выс.', tone: 'high' },
  moderate: { label: 'Умеренный', short: 'Умер.', tone: 'moderate' },
  low: { label: 'Низкий', short: 'Низ.', tone: 'low' },
  terrible: { label: 'Ужасный', short: 'Ужас.', tone: 'terrible' },
  abysmal: { label: 'Ничтожный', short: 'Ничт.', tone: 'terrible' },
  below: { label: 'Ниже нормы', short: 'Ниже', tone: 'muted' },
}

export const GM_CORE_TABLES = {
  abilityScore: [{"level":-1,"extreme":3,"high":3,"moderate":2,"low":0,"terrible":-4,"abysmal":-5},{"level":0,"extreme":3,"high":3,"moderate":2,"low":0,"terrible":-4,"abysmal":-5},{"level":1,"extreme":5,"high":4,"moderate":3,"low":1,"terrible":-4,"abysmal":-5},{"level":2,"extreme":5,"high":4,"moderate":3,"low":1,"terrible":-4,"abysmal":-5},{"level":3,"extreme":5,"high":4,"moderate":3,"low":1,"terrible":-4,"abysmal":-5},{"level":4,"extreme":6,"high":5,"moderate":3,"low":2,"terrible":-4,"abysmal":-5},{"level":5,"extreme":6,"high":5,"moderate":4,"low":2,"terrible":-4,"abysmal":-5},{"level":6,"extreme":7,"high":5,"moderate":4,"low":2,"terrible":-4,"abysmal":-5},{"level":7,"extreme":7,"high":6,"moderate":4,"low":2,"terrible":-4,"abysmal":-5},{"level":8,"extreme":7,"high":6,"moderate":4,"low":3,"terrible":-4,"abysmal":-5},{"level":9,"extreme":7,"high":6,"moderate":4,"low":3,"terrible":-4,"abysmal":-5},{"level":10,"extreme":8,"high":7,"moderate":5,"low":3,"terrible":-4,"abysmal":-5},{"level":11,"extreme":8,"high":7,"moderate":5,"low":3,"terrible":-4,"abysmal":-5},{"level":12,"extreme":8,"high":7,"moderate":5,"low":4,"terrible":-4,"abysmal":-5},{"level":13,"extreme":9,"high":8,"moderate":5,"low":4,"terrible":-4,"abysmal":-5},{"level":14,"extreme":9,"high":8,"moderate":5,"low":4,"terrible":-4,"abysmal":-5},{"level":15,"extreme":9,"high":8,"moderate":6,"low":4,"terrible":-4,"abysmal":-5},{"level":16,"extreme":10,"high":9,"moderate":6,"low":5,"terrible":-4,"abysmal":-5},{"level":17,"extreme":10,"high":9,"moderate":6,"low":5,"terrible":-4,"abysmal":-5},{"level":18,"extreme":10,"high":9,"moderate":6,"low":5,"terrible":-4,"abysmal":-5},{"level":19,"extreme":11,"high":10,"moderate":6,"low":5,"terrible":-4,"abysmal":-5},{"level":20,"extreme":11,"high":10,"moderate":7,"low":6,"terrible":-4,"abysmal":-5},{"level":21,"extreme":11,"high":10,"moderate":7,"low":6,"terrible":-4,"abysmal":-5},{"level":22,"extreme":11,"high":10,"moderate":8,"low":6,"terrible":-4,"abysmal":-5},{"level":23,"extreme":11,"high":10,"moderate":8,"low":6,"terrible":-4,"abysmal":-5},{"level":24,"extreme":13,"high":12,"moderate":9,"low":7,"terrible":-4,"abysmal":-5},{"level":25,"extreme":12,"high":10,"moderate":8,"low":6,"terrible":-5,"abysmal":-5}] as NumericTierRow[],
  perception: [{"level":-1,"extreme":9,"high":8,"moderate":5,"low":2,"terrible":0},{"level":0,"extreme":10,"high":9,"moderate":6,"low":3,"terrible":1},{"level":1,"extreme":11,"high":10,"moderate":7,"low":4,"terrible":2},{"level":2,"extreme":12,"high":11,"moderate":8,"low":5,"terrible":3},{"level":3,"extreme":14,"high":12,"moderate":9,"low":6,"terrible":4},{"level":4,"extreme":15,"high":14,"moderate":11,"low":8,"terrible":6},{"level":5,"extreme":17,"high":15,"moderate":12,"low":9,"terrible":7},{"level":6,"extreme":18,"high":17,"moderate":14,"low":11,"terrible":8},{"level":7,"extreme":20,"high":18,"moderate":15,"low":12,"terrible":10},{"level":8,"extreme":21,"high":19,"moderate":16,"low":13,"terrible":11},{"level":9,"extreme":23,"high":21,"moderate":18,"low":15,"terrible":12},{"level":10,"extreme":24,"high":22,"moderate":19,"low":16,"terrible":14},{"level":11,"extreme":26,"high":24,"moderate":21,"low":18,"terrible":15},{"level":12,"extreme":27,"high":25,"moderate":22,"low":19,"terrible":16},{"level":13,"extreme":29,"high":26,"moderate":23,"low":20,"terrible":18},{"level":14,"extreme":30,"high":28,"moderate":25,"low":22,"terrible":19},{"level":15,"extreme":32,"high":29,"moderate":26,"low":23,"terrible":20},{"level":16,"extreme":33,"high":30,"moderate":28,"low":25,"terrible":22},{"level":17,"extreme":35,"high":32,"moderate":29,"low":26,"terrible":23},{"level":18,"extreme":36,"high":33,"moderate":30,"low":27,"terrible":24},{"level":19,"extreme":38,"high":35,"moderate":32,"low":29,"terrible":26},{"level":20,"extreme":39,"high":36,"moderate":33,"low":30,"terrible":27},{"level":21,"extreme":41,"high":38,"moderate":35,"low":32,"terrible":28},{"level":22,"extreme":43,"high":39,"moderate":36,"low":33,"terrible":30},{"level":23,"extreme":44,"high":40,"moderate":37,"low":34,"terrible":31},{"level":24,"extreme":46,"high":42,"moderate":38,"low":36,"terrible":32},{"level":25,"extreme":47,"high":43,"moderate":39,"low":35,"terrible":32}] as NumericTierRow[],
  skill: [{"level":-1,"extreme":8,"high":5,"moderate":4,"low":2,"terrible":1},{"level":0,"extreme":9,"high":6,"moderate":5,"low":3,"terrible":2},{"level":1,"extreme":10,"high":7,"moderate":6,"low":4,"terrible":3},{"level":2,"extreme":11,"high":8,"moderate":7,"low":5,"terrible":4},{"level":3,"extreme":13,"high":10,"moderate":9,"low":7,"terrible":5},{"level":4,"extreme":15,"high":12,"moderate":10,"low":8,"terrible":7},{"level":5,"extreme":16,"high":13,"moderate":12,"low":10,"terrible":8},{"level":6,"extreme":18,"high":15,"moderate":13,"low":11,"terrible":9},{"level":7,"extreme":20,"high":17,"moderate":15,"low":13,"terrible":11},{"level":8,"extreme":21,"high":18,"moderate":16,"low":14,"terrible":12},{"level":9,"extreme":23,"high":20,"moderate":18,"low":16,"terrible":13},{"level":10,"extreme":25,"high":22,"moderate":19,"low":17,"terrible":15},{"level":11,"extreme":26,"high":23,"moderate":21,"low":19,"terrible":16},{"level":12,"extreme":28,"high":25,"moderate":22,"low":20,"terrible":17},{"level":13,"extreme":30,"high":27,"moderate":24,"low":22,"terrible":19},{"level":14,"extreme":31,"high":28,"moderate":25,"low":23,"terrible":20},{"level":15,"extreme":33,"high":30,"moderate":27,"low":25,"terrible":21},{"level":16,"extreme":35,"high":32,"moderate":28,"low":26,"terrible":23},{"level":17,"extreme":36,"high":33,"moderate":30,"low":28,"terrible":24},{"level":18,"extreme":38,"high":35,"moderate":31,"low":29,"terrible":25},{"level":19,"extreme":40,"high":37,"moderate":33,"low":31,"terrible":27},{"level":20,"extreme":41,"high":38,"moderate":34,"low":32,"terrible":28},{"level":21,"extreme":43,"high":40,"moderate":36,"low":34,"terrible":29},{"level":22,"extreme":45,"high":42,"moderate":37,"low":35,"terrible":31},{"level":23,"extreme":46,"high":43,"moderate":38,"low":36,"terrible":32},{"level":24,"extreme":48,"high":45,"moderate":40,"low":38,"terrible":33},{"level":25,"extreme":49,"high":46,"moderate":41,"low":39,"terrible":34}] as NumericTierRow[],
  armorClass: [{"level":-1,"extreme":18,"high":15,"moderate":14,"low":12},{"level":0,"extreme":19,"high":16,"moderate":15,"low":13},{"level":1,"extreme":19,"high":16,"moderate":15,"low":13},{"level":2,"extreme":21,"high":18,"moderate":17,"low":15},{"level":3,"extreme":22,"high":19,"moderate":18,"low":16},{"level":4,"extreme":24,"high":21,"moderate":20,"low":18},{"level":5,"extreme":25,"high":22,"moderate":21,"low":19},{"level":6,"extreme":27,"high":24,"moderate":23,"low":21},{"level":7,"extreme":28,"high":25,"moderate":24,"low":22},{"level":8,"extreme":30,"high":27,"moderate":26,"low":24},{"level":9,"extreme":31,"high":28,"moderate":27,"low":25},{"level":10,"extreme":33,"high":30,"moderate":29,"low":27},{"level":11,"extreme":34,"high":31,"moderate":30,"low":28},{"level":12,"extreme":36,"high":33,"moderate":32,"low":30},{"level":13,"extreme":37,"high":34,"moderate":33,"low":31},{"level":14,"extreme":39,"high":36,"moderate":35,"low":33},{"level":15,"extreme":40,"high":37,"moderate":36,"low":34},{"level":16,"extreme":42,"high":39,"moderate":38,"low":36},{"level":17,"extreme":43,"high":40,"moderate":39,"low":37},{"level":18,"extreme":45,"high":42,"moderate":41,"low":39},{"level":19,"extreme":46,"high":43,"moderate":42,"low":40},{"level":20,"extreme":48,"high":45,"moderate":44,"low":42},{"level":21,"extreme":49,"high":46,"moderate":45,"low":43},{"level":22,"extreme":51,"high":48,"moderate":47,"low":45},{"level":23,"extreme":52,"high":49,"moderate":48,"low":46},{"level":24,"extreme":54,"high":51,"moderate":50,"low":48},{"level":25,"extreme":55,"high":52,"moderate":51,"low":49}] as NumericTierRow[],
  savingThrow: [{"level":-1,"extreme":9,"high":8,"moderate":5,"low":2,"terrible":0},{"level":0,"extreme":10,"high":9,"moderate":6,"low":3,"terrible":1},{"level":1,"extreme":11,"high":10,"moderate":7,"low":4,"terrible":2},{"level":2,"extreme":12,"high":11,"moderate":8,"low":5,"terrible":3},{"level":3,"extreme":14,"high":12,"moderate":9,"low":6,"terrible":4},{"level":4,"extreme":15,"high":14,"moderate":11,"low":8,"terrible":6},{"level":5,"extreme":17,"high":15,"moderate":12,"low":9,"terrible":7},{"level":6,"extreme":18,"high":17,"moderate":14,"low":11,"terrible":8},{"level":7,"extreme":20,"high":18,"moderate":15,"low":12,"terrible":10},{"level":8,"extreme":21,"high":19,"moderate":16,"low":13,"terrible":11},{"level":9,"extreme":23,"high":21,"moderate":18,"low":15,"terrible":12},{"level":10,"extreme":24,"high":22,"moderate":19,"low":16,"terrible":14},{"level":11,"extreme":26,"high":24,"moderate":21,"low":18,"terrible":15},{"level":12,"extreme":27,"high":25,"moderate":22,"low":19,"terrible":16},{"level":13,"extreme":29,"high":26,"moderate":23,"low":20,"terrible":18},{"level":14,"extreme":30,"high":28,"moderate":25,"low":22,"terrible":19},{"level":15,"extreme":32,"high":29,"moderate":26,"low":23,"terrible":20},{"level":16,"extreme":33,"high":30,"moderate":28,"low":25,"terrible":22},{"level":17,"extreme":35,"high":32,"moderate":29,"low":26,"terrible":23},{"level":18,"extreme":36,"high":33,"moderate":30,"low":27,"terrible":24},{"level":19,"extreme":38,"high":35,"moderate":32,"low":29,"terrible":26},{"level":20,"extreme":39,"high":36,"moderate":33,"low":30,"terrible":27},{"level":21,"extreme":41,"high":38,"moderate":35,"low":32,"terrible":28},{"level":22,"extreme":43,"high":39,"moderate":36,"low":33,"terrible":30},{"level":23,"extreme":44,"high":40,"moderate":37,"low":34,"terrible":31},{"level":24,"extreme":46,"high":42,"moderate":38,"low":36,"terrible":32},{"level":25,"extreme":47,"high":43,"moderate":39,"low":35,"terrible":32}] as NumericTierRow[],
  hitPoints: [{"level":-1,"high":[9,10],"moderate":[7,8],"low":[5,6]},{"level":0,"high":[17,20],"moderate":[14,16],"low":[11,13]},{"level":1,"high":[24,26],"moderate":[19,21],"low":[14,16]},{"level":2,"high":[36,40],"moderate":[28,32],"low":[21,25]},{"level":3,"high":[53,59],"moderate":[42,48],"low":[31,37]},{"level":4,"high":[72,78],"moderate":[57,63],"low":[42,48]},{"level":5,"high":[91,97],"moderate":[72,78],"low":[53,59]},{"level":6,"high":[115,123],"moderate":[91,99],"low":[67,75]},{"level":7,"high":[140,148],"moderate":[111,119],"low":[82,90]},{"level":8,"high":[165,173],"moderate":[131,139],"low":[97,105]},{"level":9,"high":[190,198],"moderate":[151,159],"low":[112,120]},{"level":10,"high":[215,223],"moderate":[171,179],"low":[127,135]},{"level":11,"high":[240,248],"moderate":[191,199],"low":[142,150]},{"level":12,"high":[265,273],"moderate":[211,219],"low":[157,165]},{"level":13,"high":[290,298],"moderate":[231,239],"low":[172,180]},{"level":14,"high":[315,323],"moderate":[251,259],"low":[187,195]},{"level":15,"high":[340,348],"moderate":[271,279],"low":[202,210]},{"level":16,"high":[365,373],"moderate":[291,299],"low":[217,225]},{"level":17,"high":[390,398],"moderate":[311,319],"low":[232,240]},{"level":18,"high":[415,423],"moderate":[331,339],"low":[247,255]},{"level":19,"high":[440,448],"moderate":[351,359],"low":[262,270]},{"level":20,"high":[465,473],"moderate":[371,379],"low":[277,285]},{"level":21,"high":[495,505],"moderate":[395,405],"low":[295,305]},{"level":22,"high":[532,544],"moderate":[424,436],"low":[317,329]},{"level":23,"high":[569,581],"moderate":[454,466],"low":[339,351]},{"level":24,"high":[617,633],"moderate":[492,508],"low":[367,383]},{"level":25,"high":[665,685],"moderate":[530,550],"low":[395,415]}] as HpTierRow[],
  strikeAttack: [{"level":-1,"extreme":10,"high":8,"moderate":6,"low":4},{"level":0,"extreme":10,"high":8,"moderate":6,"low":4},{"level":1,"extreme":11,"high":9,"moderate":7,"low":5},{"level":2,"extreme":13,"high":11,"moderate":9,"low":7},{"level":3,"extreme":14,"high":12,"moderate":10,"low":8},{"level":4,"extreme":16,"high":14,"moderate":12,"low":9},{"level":5,"extreme":17,"high":15,"moderate":13,"low":11},{"level":6,"extreme":19,"high":17,"moderate":15,"low":12},{"level":7,"extreme":20,"high":18,"moderate":16,"low":13},{"level":8,"extreme":22,"high":20,"moderate":18,"low":15},{"level":9,"extreme":23,"high":21,"moderate":19,"low":16},{"level":10,"extreme":25,"high":23,"moderate":21,"low":17},{"level":11,"extreme":27,"high":24,"moderate":22,"low":19},{"level":12,"extreme":28,"high":26,"moderate":24,"low":20},{"level":13,"extreme":29,"high":27,"moderate":25,"low":21},{"level":14,"extreme":31,"high":29,"moderate":27,"low":23},{"level":15,"extreme":32,"high":30,"moderate":28,"low":24},{"level":16,"extreme":34,"high":32,"moderate":30,"low":25},{"level":17,"extreme":35,"high":33,"moderate":31,"low":27},{"level":18,"extreme":37,"high":35,"moderate":33,"low":28},{"level":19,"extreme":38,"high":36,"moderate":34,"low":29},{"level":20,"extreme":40,"high":38,"moderate":36,"low":31},{"level":21,"extreme":41,"high":39,"moderate":37,"low":32},{"level":22,"extreme":43,"high":41,"moderate":39,"low":33},{"level":23,"extreme":44,"high":42,"moderate":40,"low":35},{"level":24,"extreme":46,"high":44,"moderate":42,"low":36},{"level":25,"extreme":47,"high":45,"moderate":43,"low":37}] as NumericTierRow[],
  strikeDamage: [{"level":-1,"extreme":{"formula":"1d6+1","avg":4.5},"high":{"formula":"1d4+1","avg":3.5},"moderate":{"formula":"1d4","avg":2.5},"low":{"formula":"1d4","avg":2.5}},{"level":0,"extreme":{"formula":"1d6+3","avg":6.5},"high":{"formula":"1d6+2","avg":5.5},"moderate":{"formula":"1d4+2","avg":4.5},"low":{"formula":"1d4+1","avg":3.5}},{"level":1,"extreme":{"formula":"1d8+4","avg":8.5},"high":{"formula":"1d6+3","avg":6.5},"moderate":{"formula":"1d6+2","avg":5.5},"low":{"formula":"1d4+2","avg":4.5}},{"level":2,"extreme":{"formula":"1d12+4","avg":10.5},"high":{"formula":"1d10+4","avg":9.5},"moderate":{"formula":"1d8+4","avg":8.5},"low":{"formula":"1d6+3","avg":6.5}},{"level":3,"extreme":{"formula":"1d12+8","avg":14.5},"high":{"formula":"1d10+6","avg":11.5},"moderate":{"formula":"1d8+6","avg":10.5},"low":{"formula":"1d6+5","avg":8.5}},{"level":4,"extreme":{"formula":"2d10+7","avg":18},"high":{"formula":"2d8+5","avg":14},"moderate":{"formula":"2d6+5","avg":12},"low":{"formula":"2d4+4","avg":9}},{"level":5,"extreme":{"formula":"2d12+7","avg":20},"high":{"formula":"2d8+7","avg":16},"moderate":{"formula":"2d6+6","avg":13},"low":{"formula":"2d4+6","avg":11}},{"level":6,"extreme":{"formula":"2d12+10","avg":23},"high":{"formula":"2d8+9","avg":18},"moderate":{"formula":"2d6+8","avg":15},"low":{"formula":"2d4+7","avg":12}},{"level":7,"extreme":{"formula":"2d12+12","avg":25},"high":{"formula":"2d10+9","avg":20},"moderate":{"formula":"2d8+8","avg":17},"low":{"formula":"2d6+6","avg":13}},{"level":8,"extreme":{"formula":"2d12+15","avg":28},"high":{"formula":"2d10+11","avg":22},"moderate":{"formula":"2d8+9","avg":18},"low":{"formula":"2d6+8","avg":15}},{"level":9,"extreme":{"formula":"2d12+17","avg":30},"high":{"formula":"2d10+13","avg":24},"moderate":{"formula":"2d8+11","avg":20},"low":{"formula":"2d6+9","avg":16}},{"level":10,"extreme":{"formula":"2d12+20","avg":33},"high":{"formula":"2d12+13","avg":26},"moderate":{"formula":"2d10+11","avg":22},"low":{"formula":"2d6+10","avg":17}},{"level":11,"extreme":{"formula":"2d12+22","avg":35},"high":{"formula":"2d12+15","avg":28},"moderate":{"formula":"2d10+12","avg":23},"low":{"formula":"2d8+10","avg":19}},{"level":12,"extreme":{"formula":"3d12+19","avg":38.5},"high":{"formula":"3d10+14","avg":30.5},"moderate":{"formula":"3d8+12","avg":25.5},"low":{"formula":"3d6+10","avg":20.5}},{"level":13,"extreme":{"formula":"3d12+21","avg":40.5},"high":{"formula":"3d10+16","avg":32.5},"moderate":{"formula":"3d8+14","avg":27.5},"low":{"formula":"3d6+11","avg":21.5}},{"level":14,"extreme":{"formula":"3d12+24","avg":43.5},"high":{"formula":"3d10+18","avg":34.5},"moderate":{"formula":"3d8+15","avg":28.5},"low":{"formula":"3d6+13","avg":23.5}},{"level":15,"extreme":{"formula":"3d12+26","avg":45.5},"high":{"formula":"3d12+17","avg":36.5},"moderate":{"formula":"3d10+14","avg":30.5},"low":{"formula":"3d6+14","avg":24.5}},{"level":16,"extreme":{"formula":"3d12+29","avg":48.5},"high":{"formula":"3d12+18","avg":37.5},"moderate":{"formula":"3d10+15","avg":31.5},"low":{"formula":"3d6+15","avg":25.5}},{"level":17,"extreme":{"formula":"3d12+31","avg":50.5},"high":{"formula":"3d12+19","avg":38.5},"moderate":{"formula":"3d10+16","avg":32.5},"low":{"formula":"3d6+16","avg":26.5}},{"level":18,"extreme":{"formula":"3d12+34","avg":53.5},"high":{"formula":"3d12+20","avg":39.5},"moderate":{"formula":"3d10+17","avg":33.5},"low":{"formula":"3d6+17","avg":27.5}},{"level":19,"extreme":{"formula":"4d12+29","avg":55},"high":{"formula":"4d10+20","avg":42},"moderate":{"formula":"4d8+17","avg":35},"low":{"formula":"4d6+14","avg":28}},{"level":20,"extreme":{"formula":"4d12+32","avg":58},"high":{"formula":"4d10+22","avg":44},"moderate":{"formula":"4d8+19","avg":37},"low":{"formula":"4d6+15","avg":29}},{"level":21,"extreme":{"formula":"4d12+34","avg":60},"high":{"formula":"4d10+24","avg":46},"moderate":{"formula":"4d8+20","avg":38},"low":{"formula":"4d6+17","avg":31}},{"level":22,"extreme":{"formula":"4d12+37","avg":63},"high":{"formula":"4d10+26","avg":48},"moderate":{"formula":"4d8+22","avg":40},"low":{"formula":"4d6+18","avg":32}},{"level":23,"extreme":{"formula":"4d12+39","avg":65},"high":{"formula":"4d12+24","avg":50},"moderate":{"formula":"4d10+20","avg":42},"low":{"formula":"4d6+19","avg":33}},{"level":24,"extreme":{"formula":"4d12+42","avg":68},"high":{"formula":"4d12+26","avg":52},"moderate":{"formula":"4d10+22","avg":44},"low":{"formula":"4d6+21","avg":35}},{"level":25,"extreme":{"formula":"4d12+25","avg":51},"high":{"formula":"4d12+20","avg":46},"moderate":{"formula":"4d10+18","avg":40},"low":{"formula":"4d8+14","avg":32}}] as StrikeDamageRow[],
  spellAttack: [{"level":-1,"extreme":11,"high":8,"moderate":5},{"level":0,"extreme":11,"high":8,"moderate":5},{"level":1,"extreme":12,"high":9,"moderate":6},{"level":2,"extreme":14,"high":10,"moderate":7},{"level":3,"extreme":15,"high":12,"moderate":9},{"level":4,"extreme":17,"high":13,"moderate":10},{"level":5,"extreme":18,"high":14,"moderate":11},{"level":6,"extreme":19,"high":16,"moderate":13},{"level":7,"extreme":21,"high":17,"moderate":14},{"level":8,"extreme":22,"high":18,"moderate":15},{"level":9,"extreme":24,"high":20,"moderate":17},{"level":10,"extreme":25,"high":21,"moderate":18},{"level":11,"extreme":26,"high":22,"moderate":19},{"level":12,"extreme":28,"high":24,"moderate":21},{"level":13,"extreme":29,"high":25,"moderate":22},{"level":14,"extreme":31,"high":26,"moderate":23},{"level":15,"extreme":32,"high":28,"moderate":25},{"level":16,"extreme":33,"high":29,"moderate":26},{"level":17,"extreme":35,"high":30,"moderate":27},{"level":18,"extreme":36,"high":32,"moderate":29},{"level":19,"extreme":38,"high":33,"moderate":30},{"level":20,"extreme":39,"high":34,"moderate":31},{"level":21,"extreme":40,"high":36,"moderate":33},{"level":22,"extreme":42,"high":37,"moderate":34},{"level":23,"extreme":43,"high":38,"moderate":35},{"level":24,"extreme":44,"high":40,"moderate":37},{"level":25,"extreme":46,"high":42,"moderate":38}] as NumericTierRow[],
  difficultyClass: [{"level":-1,"extreme":19,"high":16,"moderate":13},{"level":0,"extreme":19,"high":16,"moderate":13},{"level":1,"extreme":20,"high":17,"moderate":14},{"level":2,"extreme":22,"high":18,"moderate":15},{"level":3,"extreme":23,"high":20,"moderate":17},{"level":4,"extreme":25,"high":21,"moderate":18},{"level":5,"extreme":26,"high":22,"moderate":19},{"level":6,"extreme":27,"high":24,"moderate":21},{"level":7,"extreme":29,"high":25,"moderate":22},{"level":8,"extreme":30,"high":26,"moderate":23},{"level":9,"extreme":32,"high":28,"moderate":25},{"level":10,"extreme":33,"high":29,"moderate":26},{"level":11,"extreme":34,"high":30,"moderate":27},{"level":12,"extreme":36,"high":32,"moderate":29},{"level":13,"extreme":37,"high":33,"moderate":30},{"level":14,"extreme":39,"high":34,"moderate":31},{"level":15,"extreme":40,"high":36,"moderate":33},{"level":16,"extreme":41,"high":37,"moderate":34},{"level":17,"extreme":43,"high":38,"moderate":35},{"level":18,"extreme":44,"high":40,"moderate":37},{"level":19,"extreme":46,"high":41,"moderate":38},{"level":20,"extreme":47,"high":42,"moderate":39},{"level":21,"extreme":48,"high":44,"moderate":41},{"level":22,"extreme":50,"high":45,"moderate":42},{"level":23,"extreme":51,"high":46,"moderate":43},{"level":24,"extreme":52,"high":48,"moderate":45},{"level":25,"extreme":54,"high":50,"moderate":46}] as NumericTierRow[],
  areaDamage: [{"level":-1,"limited":{"formula":"1d6","avg":3.5},"unlimited":{"formula":"1d4","avg":2.5}},{"level":0,"limited":{"formula":"1d10","avg":5.5},"unlimited":{"formula":"1d6","avg":3.5}},{"level":1,"limited":{"formula":"2d6","avg":7},"unlimited":{"formula":"2d4","avg":5}},{"level":2,"limited":{"formula":"3d6","avg":10.5},"unlimited":{"formula":"2d6","avg":7}},{"level":3,"limited":{"formula":"4d6","avg":14},"unlimited":{"formula":"2d8","avg":9}},{"level":4,"limited":{"formula":"5d6","avg":17.5},"unlimited":{"formula":"3d6","avg":10.5}},{"level":5,"limited":{"formula":"6d6","avg":21},"unlimited":{"formula":"2d10","avg":11}},{"level":6,"limited":{"formula":"7d6","avg":24.5},"unlimited":{"formula":"4d6","avg":14}},{"level":7,"limited":{"formula":"8d6","avg":28},"unlimited":{"formula":"4d6","avg":14}},{"level":8,"limited":{"formula":"9d6","avg":31.5},"unlimited":{"formula":"5d6","avg":17.5}},{"level":9,"limited":{"formula":"10d6","avg":35},"unlimited":{"formula":"5d6","avg":17.5}},{"level":10,"limited":{"formula":"11d6","avg":38.5},"unlimited":{"formula":"6d6","avg":21}},{"level":11,"limited":{"formula":"12d6","avg":42},"unlimited":{"formula":"6d6","avg":21}},{"level":12,"limited":{"formula":"13d6","avg":45.5},"unlimited":{"formula":"5d8","avg":22.5}},{"level":13,"limited":{"formula":"14d6","avg":49},"unlimited":{"formula":"7d6","avg":24.5}},{"level":14,"limited":{"formula":"15d6","avg":52.5},"unlimited":{"formula":"4d12","avg":26}},{"level":15,"limited":{"formula":"16d6","avg":56},"unlimited":{"formula":"8d6","avg":28}},{"level":16,"limited":{"formula":"17d6","avg":59.5},"unlimited":{"formula":"8d6","avg":28}},{"level":17,"limited":{"formula":"18d6","avg":63},"unlimited":{"formula":"8d6","avg":28}},{"level":18,"limited":{"formula":"19d6","avg":66.5},"unlimited":{"formula":"9d6","avg":31.5}},{"level":19,"limited":{"formula":"20d6","avg":70},"unlimited":{"formula":"9d6","avg":31.5}},{"level":20,"limited":{"formula":"21d6","avg":73.5},"unlimited":{"formula":"6d10","avg":33}},{"level":21,"limited":{"formula":"22d6","avg":77},"unlimited":{"formula":"10d6","avg":35}},{"level":22,"limited":{"formula":"23d6","avg":80.5},"unlimited":{"formula":"8d8","avg":36}},{"level":23,"limited":{"formula":"24d6","avg":84},"unlimited":{"formula":"11d6","avg":38.5}},{"level":24,"limited":{"formula":"25d6","avg":87.5},"unlimited":{"formula":"11d6","avg":38.5}},{"level":25,"limited":{"formula":"26d6","avg":91},"unlimited":{"formula":"14d6","avg":49}}] as AreaDamageRow[],
  resistance: [{"level":-1,"min":1,"max":1},{"level":0,"min":1,"max":3},{"level":1,"min":2,"max":3},{"level":2,"min":2,"max":5},{"level":3,"min":3,"max":6},{"level":4,"min":4,"max":7},{"level":5,"min":4,"max":8},{"level":6,"min":5,"max":9},{"level":7,"min":5,"max":10},{"level":8,"min":6,"max":11},{"level":9,"min":6,"max":12},{"level":10,"min":7,"max":13},{"level":11,"min":7,"max":14},{"level":12,"min":8,"max":15},{"level":13,"min":8,"max":16},{"level":14,"min":9,"max":17},{"level":15,"min":9,"max":18},{"level":16,"min":9,"max":19},{"level":17,"min":10,"max":19},{"level":18,"min":10,"max":20},{"level":19,"min":11,"max":21},{"level":20,"min":11,"max":22},{"level":21,"min":12,"max":23},{"level":22,"min":12,"max":24},{"level":23,"min":13,"max":25},{"level":24,"min":13,"max":26},{"level":25,"min":13,"max":26}] as MinMaxRow[],
  weakness: [{"level":-1,"min":1,"max":1},{"level":0,"min":1,"max":3},{"level":1,"min":2,"max":3},{"level":2,"min":2,"max":5},{"level":3,"min":3,"max":6},{"level":4,"min":4,"max":7},{"level":5,"min":4,"max":8},{"level":6,"min":5,"max":9},{"level":7,"min":5,"max":10},{"level":8,"min":6,"max":11},{"level":9,"min":6,"max":12},{"level":10,"min":7,"max":13},{"level":11,"min":7,"max":14},{"level":12,"min":8,"max":15},{"level":13,"min":8,"max":16},{"level":14,"min":9,"max":17},{"level":15,"min":9,"max":18},{"level":16,"min":9,"max":19},{"level":17,"min":10,"max":19},{"level":18,"min":10,"max":20},{"level":19,"min":11,"max":21},{"level":20,"min":11,"max":22},{"level":21,"min":12,"max":23},{"level":22,"min":12,"max":24},{"level":23,"min":13,"max":25},{"level":24,"min":13,"max":26},{"level":25,"min":13,"max":26}] as MinMaxRow[],
} as const

export function clampNpcLevel(level: number): number {
  if (!Number.isFinite(level)) return 1
  return Math.max(-1, Math.min(25, Math.round(level)))
}

export function getLevelBenchmarks(level: number) {
  const lvl = clampNpcLevel(level)
  const idx = lvl + 1
  return {
    level: lvl,
    abilityScore: GM_CORE_TABLES.abilityScore[idx],
    perception: GM_CORE_TABLES.perception[idx],
    skill: GM_CORE_TABLES.skill[idx],
    armorClass: GM_CORE_TABLES.armorClass[idx],
    savingThrow: GM_CORE_TABLES.savingThrow[idx],
    hitPoints: GM_CORE_TABLES.hitPoints[idx],
    strikeAttack: GM_CORE_TABLES.strikeAttack[idx],
    strikeDamage: GM_CORE_TABLES.strikeDamage[idx],
    spellAttack: GM_CORE_TABLES.spellAttack[idx],
    difficultyClass: GM_CORE_TABLES.difficultyClass[idx],
    areaDamage: GM_CORE_TABLES.areaDamage[idx],
    resistance: GM_CORE_TABLES.resistance[idx],
    weakness: GM_CORE_TABLES.weakness[idx],
  }
}

/** Classifies a numeric stat value against GM Core tiers for the given NPC level. */
export function rateNumericStat(level: number, table: NumericTableKey, value: number): StatRating {
  const row = GM_CORE_TABLES[table][clampNpcLevel(level) + 1]
  const tiers: Array<[StatTier, number]> = []
  for (const t of ['extreme', 'high', 'moderate', 'low', 'terrible', 'abysmal'] as const) {
    const v = row[t]
    if (typeof v === 'number') tiers.push([t, v])
  }
  if (!tiers.length) return 'moderate'
  if (value > tiers[0][1] + 1) return 'above'
  if (value < tiers[tiers.length - 1][1] - 1) return 'below'
  let best: StatTier = tiers[0][0]
  let bestDist = Infinity
  for (const [tier, target] of tiers) {
    const dist = Math.abs(value - target)
    if (dist < bestDist) {
      bestDist = dist
      best = tier
    }
  }
  return best
}

export function rateHpStat(level: number, hp: number): StatRating {
  const row = GM_CORE_TABLES.hitPoints[clampNpcLevel(level) + 1]
  if (hp > row.high[1] + Math.max(4, Math.round(row.high[1] * 0.15))) return 'above'
  if (hp >= Math.round((row.high[0] + row.moderate[1]) / 2)) return 'high'
  if (hp >= Math.round((row.moderate[0] + row.low[1]) / 2)) return 'moderate'
  if (hp >= Math.max(1, row.low[0] - Math.max(3, Math.round(row.low[0] * 0.15)))) return 'low'
  return 'below'
}

export type NpcRolePreset = 'soldier' | 'brute' | 'skirmisher' | 'sniper' | 'caster' | 'support' | 'social' | 'boss'

export const NPC_ROLE_PRESETS: Array<{ key: NpcRolePreset; label: string; desc: string }> = [
  { key: 'soldier', label: 'Воин / Страж', desc: 'Высокий КБ и Стойкость, крепкие ХП, надёжный ближний удар' },
  { key: 'brute', label: 'Громила / Берсерк', desc: 'Высокие ХП и урон, умеренный КБ, слабая Воля' },
  { key: 'skirmisher', label: 'Разбойник / Застрельщик', desc: 'Высокая Реакция, мобильность и точность, умеренные ХП' },
  { key: 'sniper', label: 'Стрелок / Охотник', desc: 'Высокая меткость вдали и Восприятие, умеренный КБ, низкие ХП' },
  { key: 'caster', label: 'Маг / Заклинатель', desc: 'Высокий КС и атака заклинаний, сильная Воля, низкие ХП и КБ' },
  { key: 'support', label: 'Жрец / Поддержка', desc: 'Умеренный КБ и ХП, сильная Воля, высокий КС баффов/исцеления' },
  { key: 'social', label: 'Дипломат / Шпион', desc: 'Высокие социальные навыки и Воля, умеренная боевая мощь' },
  { key: 'boss', label: 'Босс / Командир', desc: 'Высокие КБ, ХП, Восприятие и удары; 2 сильных спасброска' },
]

const mid = ([a, b]: [number, number]) => Math.round((a + b) / 2)

/** Returns a balanced GM Core baseline patch for the given level and archetype role. */
export function buildRoleBaseline(level: number, role: NpcRolePreset): Partial<Pf2eNpc> {
  const b = getLevelBenchmarks(level)
  const attr = (t: 'extreme' | 'high' | 'moderate' | 'low') => b.abilityScore[t] ?? 0
  const ac = (t: 'extreme' | 'high' | 'moderate' | 'low') => b.armorClass[t] ?? 15
  const save = (t: 'extreme' | 'high' | 'moderate' | 'low') => b.savingThrow[t] ?? 5
  const perc = (t: 'extreme' | 'high' | 'moderate' | 'low') => b.perception[t] ?? 5
  const sk = (t: 'extreme' | 'high' | 'moderate' | 'low') => b.skill[t] ?? 5
  const hp = (t: 'high' | 'moderate' | 'low') => mid(b.hitPoints[t])

  switch (role) {
    case 'soldier':
      return {
        level: b.level,
        attributes: { str: attr('high'), dex: attr('moderate'), con: attr('high'), int: attr('low'), wis: attr('moderate'), cha: attr('low') },
        ac: { value: ac('high'), details: '' },
        hp: { max: hp('high'), details: '' },
        perception: { mod: perc('moderate'), details: '', senses: [] },
        saves: { fortitude: { value: save('high'), details: '' }, reflex: { value: save('moderate'), details: '' }, will: { value: save('moderate'), details: '' }, allSaves: '' },
        skills: { athletics: { base: sk('high') }, intimidation: { base: sk('moderate') } },
      }
    case 'brute':
      return {
        level: b.level,
        attributes: { str: attr('extreme'), dex: attr('low'), con: attr('high'), int: Math.min(0, attr('low') - 1), wis: attr('low'), cha: attr('low') },
        ac: { value: ac('moderate'), details: '' },
        hp: { max: b.hitPoints.high[1], details: '' },
        perception: { mod: perc('low'), details: '', senses: [] },
        saves: { fortitude: { value: save('high'), details: '' }, reflex: { value: save('low'), details: '' }, will: { value: save('low'), details: '' }, allSaves: '' },
        skills: { athletics: { base: sk('high') }, intimidation: { base: sk('high') } },
      }
    case 'skirmisher':
      return {
        level: b.level,
        attributes: { str: attr('moderate'), dex: attr('high'), con: attr('moderate'), int: attr('low'), wis: attr('moderate'), cha: attr('moderate') },
        ac: { value: ac('high'), details: '' },
        hp: { max: hp('moderate'), details: '' },
        perception: { mod: perc('high'), details: '', senses: [] },
        saves: { fortitude: { value: save('low'), details: '' }, reflex: { value: save('high'), details: '' }, will: { value: save('moderate'), details: '' }, allSaves: '' },
        skills: { acrobatics: { base: sk('high') }, stealth: { base: sk('high') }, thievery: { base: sk('moderate') } },
      }
    case 'sniper':
      return {
        level: b.level,
        attributes: { str: attr('low'), dex: attr('extreme'), con: attr('low'), int: attr('low'), wis: attr('high'), cha: attr('low') },
        ac: { value: ac('moderate'), details: '' },
        hp: { max: hp('low'), details: '' },
        perception: { mod: perc('high'), details: '', senses: [] },
        saves: { fortitude: { value: save('low'), details: '' }, reflex: { value: save('high'), details: '' }, will: { value: save('moderate'), details: '' }, allSaves: '' },
        skills: { stealth: { base: sk('high') }, survival: { base: sk('high') }, acrobatics: { base: sk('moderate') } },
      }
    case 'caster':
      return {
        level: b.level,
        attributes: { str: Math.min(0, attr('low') - 1), dex: attr('moderate'), con: attr('low'), int: attr('high'), wis: attr('moderate'), cha: attr('moderate') },
        ac: { value: ac('low'), details: '' },
        hp: { max: hp('low'), details: '' },
        perception: { mod: perc('moderate'), details: '', senses: [] },
        saves: { fortitude: { value: save('low'), details: '' }, reflex: { value: save('moderate'), details: '' }, will: { value: save('high'), details: '' }, allSaves: '' },
        skills: { arcana: { base: sk('high') }, occultism: { base: sk('moderate') }, society: { base: sk('moderate') } },
      }
    case 'support':
      return {
        level: b.level,
        attributes: { str: attr('low'), dex: attr('low'), con: attr('moderate'), int: attr('low'), wis: attr('high'), cha: attr('moderate') },
        ac: { value: ac('moderate'), details: '' },
        hp: { max: hp('moderate'), details: '' },
        perception: { mod: perc('high'), details: '', senses: [] },
        saves: { fortitude: { value: save('moderate'), details: '' }, reflex: { value: save('low'), details: '' }, will: { value: save('high'), details: '' }, allSaves: '' },
        skills: { religion: { base: sk('high') }, medicine: { base: sk('high') }, diplomacy: { base: sk('moderate') } },
      }
    case 'social':
      return {
        level: b.level,
        attributes: { str: attr('low'), dex: attr('moderate'), con: attr('low'), int: attr('moderate'), wis: attr('moderate'), cha: attr('high') },
        ac: { value: ac('moderate'), details: '' },
        hp: { max: hp('low'), details: '' },
        perception: { mod: perc('high'), details: '', senses: [] },
        saves: { fortitude: { value: save('low'), details: '' }, reflex: { value: save('moderate'), details: '' }, will: { value: save('high'), details: '' }, allSaves: '' },
        skills: { deception: { base: sk('high') }, diplomacy: { base: sk('high') }, society: { base: sk('high') }, intimidation: { base: sk('moderate') } },
      }
    case 'boss':
      return {
        level: b.level,
        attributes: { str: attr('high'), dex: attr('moderate'), con: attr('high'), int: attr('moderate'), wis: attr('moderate'), cha: attr('high') },
        ac: { value: ac('high'), details: '' },
        hp: { max: b.hitPoints.high[1], details: '' },
        perception: { mod: perc('high'), details: '', senses: [] },
        saves: { fortitude: { value: save('high'), details: '' }, reflex: { value: save('moderate'), details: '' }, will: { value: save('high'), details: '' }, allSaves: '' },
        skills: { athletics: { base: sk('high') }, intimidation: { base: sk('high') }, diplomacy: { base: sk('moderate') } },
      }
  }
}

export interface ComplexityBudget {
  maxAbilities: number
  maxReactions: number
  allowAura: boolean
  summary: string
}

/** Recommended complexity guidelines per level (shared by UI hints and the AI NPC agent). */
export function complexityBudgetForLevel(level: number, isBoss = false): ComplexityBudget {
  const lvl = clampNpcLevel(level)
  if (lvl <= 1 && !isBoss) {
    return {
      maxAbilities: 2,
      maxReactions: 1,
      allowAura: false,
      summary: 'Уровень -1..1 (рядовой): 1–2 простые способности (макс. 1 реакция), без сложных аур и громоздких комбо.',
    }
  }
  if (lvl <= 4 && !isBoss) {
    return {
      maxAbilities: 3,
      maxReactions: 1,
      allowAura: false,
      summary: 'Уровень 2–4: 2–3 сфокусированные способности (макс. 1 реакция), переиспользуйте базовые механики PF2e.',
    }
  }
  if (lvl <= 10 && !isBoss) {
    return {
      maxAbilities: 4,
      maxReactions: 1,
      allowAura: true,
      summary: 'Уровень 5–10: 3–4 способности, допускается 1 аура или фирменная 2-действенная техника.',
    }
  }
  return {
    maxAbilities: isBoss ? 6 : 5,
    maxReactions: isBoss ? 2 : 1,
    allowAura: true,
    summary: isBoss
      ? 'Босс / высокий уровень: 4–6 выразительных механик, аура, пассивки и до 2 реакций — но без избыточного дублирования.'
      : 'Уровень 11+: 4–5 сильных механик, допускаются ауры и комплексные эффекты с понятными триггерами.',
  }
}
