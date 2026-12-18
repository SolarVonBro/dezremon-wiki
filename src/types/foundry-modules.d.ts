declare module '*pf2e-npc-import.mjs' {
  export function compilePf2eNpcToFoundryActor(
    npc: any,
    opts?: {
      portraitPath?: string
      tokenPath?: string
      wikiPublicHtml?: string
      wikiPrivateHtml?: string
      resolveCompendiumItem?: ((uuid: string | null, kind: string, nameQuery: string) => Promise<any>) | null
    },
  ): Promise<{
    actorData: Record<string, any>
    stats: {
      resolvedAbilities: number
      customAbilities: number
      resolvedSpells: number
      resolvedEquipment: number
      auras: number
    }
  }>
}
