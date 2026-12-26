// Data model of the wiki. Every collection lives under worlds/{worldId}/... in Firestore.
// See docs/SCHEMA.md for the full description of collections and relations.

export type Role = 'owner' | 'master' | 'player'

/** Who can read a record. `custom` = masters + the listed players (allowedUids). */
export type Visibility = 'public' | 'members' | 'master' | 'custom'

export interface Visible {
  visibility: Visibility
  allowedUids: string[]
  createdBy: string
}

export interface Stamped {
  createdAt: number
  updatedAt: number
  createdBy: string
  updatedBy: string
}

export interface World {
  id: string
  name: string
  description: string
  ownerId: string
  /** Denormalized display name of the owner for catalog cards (fallback: profiles/{ownerId}). */
  ownerName?: string
  isPublic: boolean
  /** If true, an open world is accessible by direct link but omitted from the public catalog. */
  hiddenFromCatalog?: boolean
  /** Main TTRPG system of the setting (e.g. "Pathfinder 2e", "D&D 5e") for catalog filtering. */
  system?: string
  /** Setting genres / theme tags (e.g. "Тёмное фэнтези", "Интриги") for catalog filtering. */
  genres?: string[]
  /** True when the world's masters are actively looking for new players or GMs. */
  recruiting?: boolean
  /** Denormalized member count for public catalog cards (updated gently by masters). */
  memberCount?: number
  imageId: string | null
  headerImageId: string | null
  imageCrop?: { x: number; y: number; zoom: number } | null
  headerCrop?: { x: number; y: number; zoom: number } | null
  /** Bumped whenever a master narrows visibility of something: clients then do a full resync. */
  aclVersion: number
  settings: WorldSettings
  /** Last storage measurement (Settings → Ресурсы). */
  usage?: { bytes: number; docs: number; at: number; byCollection: Record<string, { docs: number; bytes: number }> }
  createdAt: number
  updatedAt: number
}

export interface CustomType {
  key: string // c_<id>
  label: string
  plural: string
  icon: string
}

export interface WorldReactionSettings {
  /** Master switch: completely enable or disable reactions & custom emojis in this world. */
  enabled: boolean
  /** Allow reactions on entity pages (hero). */
  onEntities: boolean
  /** Show compact reaction pills and hover quick-react bar on entity cards & table rows. */
  showInLists: boolean
  /** Allow reactions on additional posts inside entities. */
  onPosts: boolean
  /** Allow reactions on comments under entities. */
  onComments: boolean
  /** Empty array = all entity types allowed; non-empty = whitelist of entity type keys. */
  allowedEntityTypes: string[]
  /** Allow custom emojis (world + service) in reactions; false = standard Twemoji only. */
  allowCustomEmojis: boolean
  /** Allow global Delve service emojis in this world. */
  allowServiceEmojis: boolean
  /** Allow players (non-masters) to upload/delete their own world custom emojis. */
  playersCanAddEmojis: boolean
}

export interface WorldSettings {
  /** Disabled modules (entity type keys). Everything else is on. */
  disabledTypes: string[]
  customTypes: CustomType[]
  /** Types players may create on their own. */
  playerCreateTypes: string[]
  playersCanPost: boolean
  /** Legacy mirror of `reactions.playersCanAddEmojis` (kept in sync for backward compatibility). */
  playersCanAddEmojis?: boolean
  /** Owner-only global policy for emoji reactions and custom emojis in this world. */
  reactions?: Partial<WorldReactionSettings>
  defaultVisibility: Visibility
  dashboardPins: string[]
  /** Calendar used for "current date" widgets and reminders by default. */
  mainCalendarId: string | null
  accent: string | null
  /** The world overview page built from blocks (null → the standard layout, see src/components/dashboard/blocks.ts). */
  dashboard?: DashboardLayout | null
  /** World theme (src/themes/designs.ts id): on this world's pages it replaces each reader's own light/dark theme. */
  theme?: string | null
}

export type DashBlockType =
  | 'hero' | 'stats' | 'text' | 'pins' | 'entity' | 'list' | 'recent' | 'calendar' | 'map' | 'image' | 'links'
  | 'character' | 'campaigns' | 'random' | 'waiting'

/** One block of the overview page. Common fields first, then type-specific settings (unused ones are absent). */
export interface DashBlock {
  id: string
  type: DashBlockType
  /** Column the block starts at (0–11). */
  x?: number
  /** Row the block starts in (0 = top). Rows are as tall as their tallest block; blocks stretch to their rows
   *  (src/components/dashboard/layout.ts). */
  y?: number
  /** How many rows the block spans (1 when absent): a tall block next to two blocks placed one above the other. */
  rs?: number
  /** Width in twelfths of the row (12 = full width). */
  w: number
  /** Fixed height in px (the content scrolls inside); 0 = as tall as the content. */
  h: number
  /** Own title ('' → the default one of the block type). */
  title?: string
  hideTitle?: boolean
  /** Who sees the block: everybody who can open the world, members only, masters only. */
  show?: 'all' | 'members' | 'masters'
  /** card: framed; plain: no frame; accent: tinted with the accent colour */
  style?: 'card' | 'plain' | 'accent'
  /** pins: articles to show */
  ids?: string[]
  /** entity / map: the article */
  entityId?: string | null
  /** entity: card or the whole text; pins / list: cards, rows or tiles */
  view?: 'card' | 'full' | 'cards' | 'rows' | 'tiles'
  calendarId?: string | null
  /** stats / recent / random / list: only these entity types ([] → all) */
  types?: string[]
  /** list: only articles with this tag */
  tagId?: string | null
  sort?: 'recent' | 'name' | 'created'
  limit?: number
  /** text */
  html?: string
  /** image */
  imageId?: string | null
  imageCrop?: { x: number; y: number; zoom: number } | null
  caption?: string
  fit?: 'cover' | 'contain'
  /** links: buttons to articles or web pages */
  links?: Array<{ label: string; url?: string; entityId?: string | null }>
  /** hero */
  heroSize?: 'sm' | 'md' | 'lg'
  align?: 'left' | 'center'
  showDescription?: boolean
}

export interface DashboardLayout {
  /** 2 — rows (x, y = row, rs); 1 — y was a top in 4 px steps (converted on load); no x/y — the old flowing page */
  v: 1 | 2
  blocks: DashBlock[]
  /** Space between blocks. */
  gap?: 'sm' | 'md' | 'lg'
  /** Use the whole width of the window instead of the reading width. */
  wide?: boolean
}

export interface Member {
  uid: string
  role: Role
  displayName: string
  email: string
  photoURL: string | null
  joinedAt: number
  inviteCode?: string
  /** Characters this member plays (articles of type character); a character belongs to at most one member. */
  characterIds?: string[]
  /** Before many characters per member: the one character. Read as part of characterIds; dropped on the next change. */
  characterId?: string | null
  favorites?: string[]
  /** Extra sections this member may create (on top of settings.playerCreateTypes). Set by masters. */
  createTypes?: string[]
  /** Last time the member opened the world (updated at most every few hours). */
  lastSeenAt?: number
  /** Joined by an accepted join request (not an invite link). */
  viaRequest?: boolean
  /** Joined via an accepted application to a campaign of this world. */
  viaCampaignId?: string
}

export interface Ban {
  uid: string
  displayName: string
  email: string
  at: number
  by: string
}

export interface Invite {
  code: string
  role: Exclude<Role, 'owner'>
  createdBy: string
  createdAt: number
  expiresAt: number | null
  note: string
  worldName?: string
}

export type AttributeKind = 'text' | 'multiline' | 'number' | 'checkbox' | 'section' | 'link'

export interface Attribute {
  id: string
  name: string
  value: string
  kind: AttributeKind
  isPinned: boolean
  /** Private attributes are stored in the master-only secrets doc, never in the entity doc. */
  isPrivate?: boolean
}

export interface EntityLink {
  id: string
  name: string
  url: string
}

export interface Entity extends Visible, Stamped {
  id: string
  type: string
  name: string
  /** Free-form subtype, e.g. "Город" for a location (Kanka's "type" field). */
  kind: string
  parentId: string | null
  imageId: string | null
  headerImageId: string | null
  /** A picture behind the whole article page (blurred and dimmed), an image of the world's gallery. */
  backgroundImageId?: string | null
  tagIds: string[]
  aliases: string[]
  /** Type specific fields (see entityTypes.ts). */
  fields: Record<string, any>
  attributes: Attribute[]
  links: EntityLink[]
  /** Plain-text preview used in tooltips/search. */
  excerpt: string
  /** Custom tooltip text (overrides excerpt). */
  tooltip: string
  /** Entity ids mentioned in the readable body. Used for backlinks. */
  mentions: string[]
  /** Players who may edit this entity (besides masters and the author). */
  editorUids: string[]
  /** true if the master-only secrets doc exists (secret blocks / private attributes). */
  hasSecrets: boolean
  bodyRev: number
  isTemplate: boolean
  deleted: boolean
  deletedAt: number | null
  /** Comments under the article (kept here so the button «Комментарии (N)» costs no reads). */
  commentCount?: number
  /** When the last comment was written: a comment also bumps updatedAt (so the count reaches every reader), and this
   *  tells «a comment» from «an edit». */
  commentedAt?: number
  /** Discord-style emoji reactions: emojiKey (`u_<hex>`, `w_<id>`, `s_<id>`) → unique member uids. */
  reactions?: ReactionsMap
  /** Last toggled reaction key (used by Firestore rules to verify single-key non-master updates). */
  lastReactionKey?: string
  /** When the last reaction was toggled (keeps «Изменено …» from mistaking a reaction for a text edit). */
  reactedAt?: number
}

/** Map of emojiKey (`u_<hex>`, `w_<id>`, `s_<id>`) → list of unique member uids who reacted. */
export type ReactionsMap = Record<string, string[]>

/** Custom emoji stored in `worlds/{wid}/emojis/{id}` or globally in `serviceEmojis/{id}`. */
export interface CustomEmoji {
  id: string
  scope: 'world' | 'service'
  /** Shortcode without colons (2–32 chars, lowercase Latin/Cyrillic/digits/_/-). */
  name: string
  mime: string
  animated: boolean
  width: number
  height: number
  size: number
  /** Raw image bytes stored directly in Firestore (<= 256 KB); stripped after caching blob in IndexedDB. */
  data?: unknown
  createdBy: string
  createdByName?: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
}

/**
 * worlds/{w}/comments/{id} — discussion under an article, loaded only when the reader opens it. Visibility mirrors
 * the article (its allowedUids plus its author). Replies are one level deep: parentId is the thread's top comment,
 * replyTo* names the comment's author answered inside the thread.
 */
export interface Comment extends Visible, Stamped {
  id: string
  entityId: string
  parentId: string | null
  replyToUid: string | null
  replyToName: string
  text: string
  authorName: string
  authorPhoto: string | null
  /** uids of members who liked it (legacy; merged seamlessly into ❤️ `u_2764` reaction). */
  likes: string[]
  /** Discord-style emoji reactions. */
  reactions?: ReactionsMap
  lastReactionKey?: string
  editedAt: number | null
  /** Deleted while it had replies: stays as «Комментарий удалён» so the thread keeps its place. */
  removed: boolean
}

/** worlds/{w}/bodies/{entityId} — readable article text (secret blocks removed). */
export interface Body extends Visible {
  html: string
  rev: number
  updatedAt: number
  updatedBy: string
}

/** worlds/{w}/secrets/{entityId} — master only. Full text with secret blocks + private attributes. */
export interface Secrets {
  html: string
  attributes: Attribute[]
  gmNotes: string
  rev: number
  updatedAt: number
  updatedBy: string
}

export interface Post extends Visible, Stamped {
  id: string
  entityId: string
  title: string
  html: string
  order: number
  position: 'before' | 'after'
  isCollapsed: boolean
  deleted: boolean
  /** Discord-style emoji reactions. */
  reactions?: ReactionsMap
  lastReactionKey?: string
}

export type RelationKind = 'generic' | 'parent' | 'spouse' | 'sibling'

export interface Relation extends Visible, Stamped {
  id: string
  sourceId: string
  targetId: string
  /** How the source relates to the target ("наставник"). */
  label: string
  /** How the target relates to the source ("ученик"). Empty = same as label. */
  reverseLabel: string
  kind: RelationKind
  attitude: number
  colour: string
  isPinned: boolean
  deleted: boolean
}

export interface OrgMembership extends Visible, Stamped {
  id: string
  organisationId: string
  characterId: string
  role: string
  status: 'active' | 'inactive' | 'unknown'
  isPinned: boolean
  order: number
}

export interface InventoryRow extends Visible, Stamped {
  id: string
  ownerId: string
  itemId: string | null
  name: string
  amount: number
  group: string
  description: string
  isEquipped: boolean
  order: number
}

export interface EntityAbility extends Visible, Stamped {
  id: string
  entityId: string
  abilityId: string
  charges: number
  usedCharges: number
  note: string
  order: number
}

export interface QuestElement extends Visible, Stamped {
  id: string
  questId: string
  entityId: string | null
  name: string
  role: string
  html: string
  colour: string
  order: number
}

export interface CalendarDate {
  year: number
  month: number // 1-based
  day: number
}

export interface Reminder extends Visible, Stamped {
  id: string
  calendarId: string
  entityId: string | null
  name: string
  year: number
  month: number
  day: number
  length: number
  colour: string
  comment: string
  kind: 'event' | 'birth' | 'death' | 'other'
  isRecurring: boolean
  recurPeriod: 'year' | 'month'
  recurUntil: number | null
}

export interface TimelineEra extends Visible, Stamped {
  id: string
  timelineId: string
  name: string
  abbreviation: string
  startYear: number | null
  endYear: number | null
  html: string
  order: number
  isCollapsed: boolean
}

export interface TimelineElement extends Visible, Stamped {
  id: string
  timelineId: string
  eraId: string | null
  entityId: string | null
  name: string
  date: string
  year: number | null
  html: string
  icon: string
  colour: string
  order: number
  isCollapsed: boolean
}

export interface MapLayer extends Visible, Stamped {
  id: string
  mapId: string
  name: string
  imageId: string | null
  order: number
  kind: 'overlay' | 'base'
  opacity: number
}

export interface MapGroup extends Visible, Stamped {
  id: string
  mapId: string
  name: string
  order: number
  isShown: boolean
}

export interface LatLng { lat: number; lng: number }

export interface MapMarker extends Visible, Stamped {
  id: string
  mapId: string
  groupId: string | null
  entityId: string | null
  name: string
  lat: number
  lng: number
  shape: 'marker' | 'label' | 'circle' | 'polygon'
  icon: string
  colour: string
  fontColour: string
  opacity: number
  size: number
  radius: number
  points: LatLng[]
  html: string
  isDraggable: boolean
}

export interface ConversationMessage extends Visible, Stamped {
  id: string
  conversationId: string
  authorEntityId: string | null
  authorName: string
  text: string
}

export interface ImageMeta extends Visible, Stamped {
  id: string
  name: string
  mime: string
  width: number
  height: number
  size: number
  chunkCount: number
  /** Small WebP data URL for grids and avatars. */
  thumb: string
  folder: string
  deleted: boolean
}

export interface Revision {
  id: string
  entityId: string
  postId: string | null
  name: string
  html: string
  createdAt: number
  createdBy: string
  createdByName: string
}

export interface Bookmark extends Visible, Stamped {
  id: string
  name: string
  icon: string
  target: 'entity' | 'type' | 'url' | 'tag'
  entityId: string | null
  typeKey: string | null
  url: string
  order: number
}

/** Collections that hang off an entity and are loaded on demand. */
export const CHILD_COLLECTIONS = [
  'posts', 'orgMembers', 'inventory', 'entityAbilities', 'questElements', 'reminders',
  'timelineEras', 'timelineElements', 'mapLayers', 'mapGroups', 'mapMarkers', 'messages',
] as const
export type ChildCollection = (typeof CHILD_COLLECTIONS)[number]

/** worlds/{w}/joinRequests/{uid} — a signed-in user asks to be let into the world. */
export interface JoinRequest {
  uid: string
  displayName: string
  email: string
  photoURL: string | null
  message: string
  /** In-app path the user came from (e.g. the article a link pointed to). */
  fromPath: string
  /** Known only for open worlds at request time; filled by the master on decision otherwise. */
  worldName: string
  status: 'pending' | 'rejected'
  createdAt: number
  updatedAt: number
  decidedBy?: string
  decidedAt?: number
}

// ======================= service level =======================

/** users/{uid} — profile mirror written on every sign-in (readable by the user and service admins). */
export interface UserProfile {
  uid: string
  displayName: string
  email: string
  /** the sign-in provider's photo */
  photoURL: string | null
  /** the user's own picture (framed square, data URL) — shown instead of photoURL when set */
  avatar?: string | null
  lastSeen: number
  createdAt?: number
}

/**
 * profiles/{uid} — the public card of an account (no e-mail): anyone with the uid may read it, for the user's page
 * (#/u/{uid}) reached from comments and member lists. Written by the user on every sign-in.
 */
export interface PublicProfile {
  uid: string
  displayName: string
  photoURL: string | null
  /** first sign-in seen by the service */
  since: number
  updatedAt: number
}

/** serviceBans/{uid} — the account was blocked by a service administrator. */
export interface ServiceBan {
  uid: string
  reason: string
  createdAt: number
  createdBy: string
}

/** service/config — settings of the whole service, edited in the admin panel. */
export interface ServiceConfig {
  /** YouTube Data API v3 key (search in music rooms). Restrict it to the site's referrer in Google Cloud. */
  youtubeApiKey: string
}

/** serviceSecrets/telegram — admin-only Telegram bot settings for mirroring news into a specific forum topic. */
export interface TelegramNewsConfig {
  /** Bot token from @BotFather (readable & writable ONLY by service admins). */
  botToken: string
  /** Supergroup chat id (e.g. -1001234567890) or @username. */
  chatId: string
  /** Target Forum Topic thread id (positive integer, e.g. 42). Required to post strictly into one specific topic. */
  topicId: number | null
  /** Optional human-friendly label for the topic shown in the admin UI. */
  topicLabel?: string
  /** Whether the "Send to Telegram" checkbox is enabled by default when publishing a new post. */
  enabledByDefault: boolean
  /** Append a link to the full news article on the site. */
  includeSiteLink: boolean
}

/** serviceImages/{id} — public service-level image (used in news covers and news rich-text bodies). */
export interface ServiceImageMeta {
  id: string
  name: string
  mime: string
  width: number
  height: number
  size: number
  chunkCount: number
  thumb: string
  createdBy: string
  createdAt: number
}

/** serviceNews/{id} — service-wide news / release announcements displayed on the Home page. */
export interface NewsPost {
  id: string
  title: string
  /** Short plain-text summary for cards (auto-derived from html if left empty). */
  summary: string
  /** Full RichEditor HTML (may contain `svc_...` images). */
  html: string
  /** Optional cover image id in serviceImages (prefixed with `svc_`). */
  coverImageId: string | null
  coverCrop?: { x: number; y: number; zoom: number } | null
  /** Referenced SemVer versions from src/data/changelog.ts (e.g. ['1.4.0']). */
  versions: string[]
  published: boolean
  pinned: boolean
  publishedAt: number
  createdAt: number
  updatedAt: number
  createdBy: string
  authorName: string
  telegramSentAt?: number | null
  telegramMessageId?: number | null
}

// ======================= campaigns =======================

export type CampaignRole = 'gm' | 'player'
export type CampaignStatus = 'planning' | 'active' | 'paused' | 'finished'
/** How long the game is meant to run (shown as «Ваншот», «Короткий кампейн»…; see FORMAT_LABELS). */
export type CampaignFormat = 'oneshot' | 'short' | 'long' | 'open'

/**
 * campaigns/{cid}. A campaign is played in a world and lives on that world's pages (#/w/{wid}/campaigns/{cid});
 * it is stored next to worlds so its players need no world-wide queries. `worldId` is required on creation (old
 * records may lack it). The world's masters run every campaign of their world. memberUids/gmUids mirror the
 * participants subcollection so rules and "my campaigns" need no extra reads.
 */
export interface Campaign {
  id: string
  name: string
  description: string
  /** Small cover image as a data URL: lists show it without reading the world (a copy of coverImageId's thumbnail). */
  cover: string | null
  /** The cover in full size: an image of the world's gallery (opens full screen), framed by coverCrop. */
  coverImageId?: string | null
  coverCrop?: { x: number; y: number; zoom: number } | null
  /** A picture behind the whole game page (blurred and dimmed), an image of the world's gallery. */
  backgroundImageId?: string | null
  backgroundCrop?: { x: number; y: number; zoom: number } | null
  worldId: string | null
  /** Denormalized for display; players may have no access to the world itself. */
  worldName: string
  ownerId: string
  gmUids: string[]
  memberUids: string[]
  status: CampaignStatus
  /** Free text: "по пятницам в 19:00". */
  schedule: string
  nextSessionAt: number | null
  /** The campaign's tag in its world (a tag article with fields.campaignId = this id, named «⚔ name»). */
  tagId?: string | null
  /** Characters of the world each participant plays in this campaign now: uid → entity ids. */
  characters?: Record<string, string[]>
  /** The music room created with the campaign (same name, owned by the campaign's creator, open to its members). */
  roomId?: string | null
  /** Ваншот, короткий или длительный кампейн, открытый стол (null — not said). */
  format?: CampaignFormat | null
  /** «Вводная»: what to know before the game — genre, mood, system, level… as name/value lines. */
  intro?: Array<{ name: string; value: string }>
  /** Explicit opt-in: show this game's public card in the service-wide «Игры» catalog. */
  isListed?: boolean
  /** True when the GM is recruiting players (allows applications from the catalog). */
  recruiting?: boolean
  /** Optional target number of players (excluding GMs) for free-seat display and filtering. */
  maxPlayers?: number | null
  /** Main TTRPG system (also falls back to intro['Система'] when empty). */
  system?: string
  /** Genre / mood tags (also enriched from intro['Жанр'/'Настроение']). */
  genres?: string[]
  /** Denormalized creator/GM display name for catalog cards (fallback: profiles/{ownerId}). */
  ownerName?: string
  /** Optional contact info for applicants (Discord, Telegram, etc.). */
  contact?: string
  createdAt: number
  updatedAt: number
}

export type CampaignApplicationStatus = 'pending' | 'rejected'

/** campaigns/{cid}/applications/{uid} — a signed-in user's request to join a recruiting game from the catalog. */
export interface CampaignApplication {
  uid: string
  displayName: string
  email: string
  photoURL: string | null
  message: string
  campaignName: string
  worldId: string | null
  worldName: string
  status: CampaignApplicationStatus
  decidedBy?: string
  decidedAt?: number
  createdAt: number
  updatedAt: number
}

/** campaigns/{cid}/participants/{uid}. Not "members": that collection group means world membership. */
export interface CampaignParticipant {
  uid: string
  role: CampaignRole
  displayName: string
  photoURL: string | null
  /** Before campaign.characters: one character (an article of the world) and/or just a name. Still shown. */
  characterId: string | null
  characterName: string
  joinedAt: number
  inviteCode?: string
}

/** campaigns/{cid}/sessions/{sid} — the campaign journal, one record per game session. */
export interface CampaignSession {
  id: string
  number: number
  title: string
  date: number | null
  status: 'planned' | 'done'
  html: string
  createdBy: string
  createdAt: number
  updatedAt: number
}

export interface CampaignInvite {
  code: string
  role: CampaignRole
  createdBy: string
  createdAt: number
  expiresAt: number | null
  campaignName: string
  /** The campaign's world at invite time and a world invite created together with this one (or null). */
  worldId: string | null
  worldInviteCode: string | null
}

// ======================= music rooms =======================

export interface QueueItem {
  id: string
  videoId: string
  title: string
  /** seconds, 0 = not known yet */
  duration: number
  addedBy: string
  addedByName: string
  /** play only a part of the video: start at `start` s; `end` > 0 = stop at that second, < 0 = that many seconds before the end */
  start?: number
  end?: number
  /** playback speed (YouTube supports 0.25…2) */
  rate?: number
}

export type LoopMode = 'off' | 'one' | 'all'

/**
 * rooms/{rid}/tracks/{tid} — one synchronized YouTube player. Every room has the main track (music, shown as video)
 * and any number of extra layers (rain, tavern noise…) that play at the same time with their own volume.
 * Playback state: `position` video seconds since the item's start at server time `at`; while playing,
 * video time now = item.start + position + (serverNow - at) × item.rate.
 */
export interface RoomTrack {
  id: string
  name: string
  kind: 'main' | 'layer'
  order: number
  queue: QueueItem[]
  current: string | null
  playing: boolean
  /** seconds of VIDEO time since the current item's start (item.start), valid at server time `at` */
  position: number
  at: number
  /** 0..100, set by whoever controls the room, applies to everybody (each listener also has a local volume) */
  volume: number
  loop: LoopMode
  shuffle: boolean
  /** when false, playback stops at the end of the track instead of automatically switching to the next item (default true) */
  autoNext?: boolean
  /** bumped on every control change */
  rev: number
  /** set = the track walks through this saved playlist of the room instead of its own queue */
  playlistId?: string | null
  /** (older data) name of a playlist once copied into the queue */
  playlistName?: string
  /** client-only: true while a local optimistic write still has an uncommitted serverTimestamp() */
  pendingAt?: boolean
  updatedAt: number
  updatedBy: string
}

/**
 * rooms/{rid}/playlists/{pid} — a saved, named list of videos in the room ("Бой", "Таверна"…). A track can play it
 * directly (track.playlistId) and walk through it like a queue; or its items can be copied to the end of a queue.
 */
export interface RoomPlaylist {
  id: string
  name: string
  items: QueueItem[]
  order: number
  createdBy: string
  createdByName: string
  createdAt: number
  updatedAt: number
}

export type RoomAccess = 'link' | 'campaign'

/** rooms/{rid} — a Watch2Gether-like listening room. */
export interface Room {
  id: string
  name: string
  ownerId: string
  ownerName: string
  /** may control playback and settings besides the owner */
  hostUids: string[]
  /** everybody who has entered (for "my rooms") */
  memberUids: string[]
  campaignId: string | null
  campaignName: string
  access: RoomAccess
  controlMode: 'hosts' | 'everyone'
  createdAt: number
  updatedAt: number
  lastActiveAt: number
}

/** rooms/{rid}/listeners/{uid} — presence, refreshed by a heartbeat while the room is open. */
export interface RoomListener {
  uid: string
  displayName: string
  photoURL: string | null
  at: number
  joinedAt: number
  /** ISO 3166-1 alpha-2 country code detected from the listener's IP (e.g. 'RU', 'DE', 'NL'), or null if unknown */
  country?: string | null
  /** videos that failed to play in this listener's YouTube player: videoId → YT error code */
  failedVideos?: Record<string, number>
  /** videos that played cleanly in this listener's player even if IP country looked blocked (e.g. YouTube-only proxy) */
  okVideos?: string[]
  /** true if the YouTube IFrame API itself failed to load in this listener's browser */
  ytBlocked?: boolean
}

export interface RoomMessage {
  id: string
  uid: string
  name: string
  text: string
  at: number
}
