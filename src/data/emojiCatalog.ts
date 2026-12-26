// Curated Discord-style standard emoji catalog backed by Twemoji SVG (same artwork set as Discord).
// Pure module (no Firebase/DOM imports) so it can be unit-tested directly in Node.

export const TWEMOJI_CDN_BASE = 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg'

export type EmojiCategoryId =
  | 'smileys'
  | 'people'
  | 'fantasy'
  | 'nature'
  | 'food'
  | 'travel'
  | 'symbols'
  | 'flags'

export interface EmojiCategoryMeta {
  id: EmojiCategoryId
  label: string
  icon: string
}

export const EMOJI_CATEGORIES: readonly EmojiCategoryMeta[] = [
  { id: 'smileys', label: 'Смайлы и эмоции', icon: 'smile' },
  { id: 'people', label: 'Жесты и люди', icon: 'users' },
  { id: 'fantasy', label: 'НРИ и фэнтези', icon: 'swords' },
  { id: 'nature', label: 'Природа и существа', icon: 'paw-print' },
  { id: 'food', label: 'Еда и таверна', icon: 'beer' },
  { id: 'travel', label: 'Места и путешествия', icon: 'compass' },
  { id: 'symbols', label: 'Символы и сердца', icon: 'heart' },
  { id: 'flags', label: 'Флаги и знаки', icon: 'flag' },
]

export interface SkinToneOption {
  id: string // '' = default yellow, or hex modifier '1f3fb'..'1f3ff'
  label: string
  color: string
  char: string
}

export const SKIN_TONES: readonly SkinToneOption[] = [
  { id: '', label: 'По умолчанию', color: '#ffcc4d', char: '' },
  { id: '1f3fb', label: 'Светлый', color: '#f7dece', char: '\u{1f3fb}' },
  { id: '1f3fc', label: 'Светло-средний', color: '#f3d2a2', char: '\u{1f3fc}' },
  { id: '1f3fd', label: 'Средний', color: '#d5ab88', char: '\u{1f3fd}' },
  { id: '1f3fe', label: 'Смуглый', color: '#af7e57', char: '\u{1f3fe}' },
  { id: '1f3ff', label: 'Тёмный', color: '#7c533e', char: '\u{1f3ff}' },
]

export interface StandardEmoji {
  /** Unicode character(s). */
  char: string
  /** Normalized Twemoji hex codepoint sequence (e.g. '1f525', '2694'). */
  hex: string
  /** Reaction key stored in Firestore (`u_<hex>`). */
  key: string
  /** Discord-like shortcode without colons (e.g. 'fire', 'crossed_swords'). */
  slug: string
  /** Primary Russian label (first phrase before comma/keywords). */
  title: string
  /** Lowercased search haystack (slug + Russian title + synonyms). */
  search: string
  category: EmojiCategoryId
  skin?: boolean
}

/**
 * Converts a Unicode emoji sequence to the exact lowercase hex filename Twemoji uses.
 * Twemoji strips variation selector U+FE0F unless the sequence contains a ZWJ (U+200D).
 */
export function twemojiHex(unicode: string): string {
  const cps: string[] = []
  for (const ch of unicode) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) cps.push(cp.toString(16))
  }
  const hasZwj = cps.includes('200d')
  const filtered = hasZwj ? cps : cps.filter((c) => c !== 'fe0f')
  return filtered.join('-')
}

/** Builds a Twemoji SVG URL for a normalized hex code (e.g. '1f525' or '1f44d-1f3fd'). */
export function twemojiUrlFromHex(hex: string): string {
  const clean = hex.trim().toLowerCase().replace(/[^0-9a-f-]/g, '')
  return `${TWEMOJI_CDN_BASE}/${clean}.svg`
}

/** Reconstructs the Unicode glyph from a Twemoji hex sequence (for accessible alt & CDN error fallback). */
export function hexToUnicode(hex: string): string {
  const parts = hex.split('-').map((p) => Number.parseInt(p, 16)).filter((n) => Number.isFinite(n) && n > 0 && n <= 0x10ffff)
  if (!parts.length) return ''
  try {
    return String.fromCodePoint(...parts)
  } catch {
    return ''
  }
}

/** Applies a Fitzpatrick skin-tone modifier to a single-codepoint base emoji (e.g. 👍 + 1f3fd -> 👍🏽). */
export function applySkinTone(unicode: string, toneHex: string): string {
  if (!toneHex) return unicode
  const toneCp = Number.parseInt(toneHex, 16)
  if (!Number.isFinite(toneCp)) return unicode
  const toneChar = String.fromCodePoint(toneCp)
  // Strip variation selector before appending skin tone (e.g. ✌️ -> ✌🏽)
  const stripped = unicode.replace(/\ufe0f/g, '')
  if (stripped.includes('\u200d')) {
    const idx = stripped.indexOf('\u200d')
    return stripped.slice(0, idx) + toneChar + stripped.slice(idx)
  }
  return stripped + toneChar
}

export function unicodeToReactionKey(unicode: string): string {
  return `u_${twemojiHex(unicode)}`
}

type RawRow = [char: string, slug: string, ru: string, skin?: 1]

const RAW_BY_CAT: Record<EmojiCategoryId, RawRow[]> = {
  smileys: [
    ['😀', 'grinning', 'улыбка радость смайл'],
    ['😃', 'smiley', 'радость весёлый'],
    ['😄', 'smile', 'смех улыбка довольный'],
    ['😁', 'grin', 'оскал довольный улыбка'],
    ['😆', 'laughing', 'хаха смешно ржу'],
    ['😅', 'sweat_smile', 'неловко фух пот улыбка'],
    ['🤣', 'rofl', 'ржу истерика катаюсь смешно'],
    ['😂', 'joy', 'слёзы радости смех лол кек'],
    ['🙂', 'slightly_smiling_face', 'лёгкая улыбка ок'],
    ['🙃', 'upside_down_face', 'перевёрнутый сарказм ирония'],
    ['🫠', 'melting_face', 'таю расплавился кринж'],
    ['😉', 'wink', 'подмигивание намёк'],
    ['😊', 'blush', 'смущение мило тепло'],
    ['😇', 'innocent', 'ангел нимб невинный святой'],
    ['🥰', 'smiling_face_with_3_hearts', 'влюблён милота обожаю'],
    ['😍', 'heart_eyes', 'глаза сердечки восторг любовь'],
    ['🤩', 'star_struck', 'звёзды в глазах вау восхищение'],
    ['😘', 'kissing_heart', 'поцелуй чмок любовь'],
    ['😋', 'yum', 'вкусно ням аппетит'],
    ['😛', 'stuck_out_tongue', 'язык дразнюсь'],
    ['😜', 'stuck_out_tongue_winking_eye', 'безумие подмигиваю язык'],
    ['🤪', 'zany_face', 'сумасшедший чокнутый дурачусь'],
    ['🤨', 'face_with_raised_eyebrow', 'подозрение бровь хм серьёзно'],
    ['🧐', 'monocle_face', 'монокль детектив расследование проверка'],
    ['🤓', 'nerd_face', 'ботаник очки умник душнила правила'],
    ['😎', 'sunglasses', 'крутой очки стиль босс'],
    ['🥳', 'partying_face', 'праздник вечеринка поздравляю ура'],
    ['😏', 'smirk', 'ухмылка хитрый коварный'],
    ['😒', 'unamused', 'недоволен скука косой взгляд'],
    ['😞', 'disappointed', 'разочарование грусть печаль'],
    ['😔', 'pensive', 'задумчивый грустный вздох'],
    ['😟', 'worried', 'волнение тревога переживаю'],
    ['😕', 'confused', 'растерянность непонятно'],
    ['🙁', 'slightly_frowning_face', 'грустно хмурый'],
    ['☹️', 'frowning_face', 'печаль расстроен'],
    ['😣', 'persevere', 'терплю боль напряг'],
    ['😖', 'confounded', 'смятение досада'],
    ['😫', 'tired_face', 'устал выгорел'],
    ['😩', 'weary', 'изнеможение ну почему'],
    ['🥺', 'pleading_face', 'умоляю котик глазки пожалуйста'],
    ['😢', 'cry', 'плачу слеза грустно'],
    ['😭', 'sob', 'рыдаю реву слёзы драма'],
    ['😤', 'triumph', 'фыркаю пар из носа победа злость'],
    ['😠', 'angry', 'злой сердитый гнев'],
    ['😡', 'rage', 'ярость бешенство красный злой'],
    ['🤬', 'face_with_symbols_over_mouth', 'мат ругаюсь проклятье цензура'],
    ['🤯', 'exploding_head', 'взрыв мозга шок сюжетный поворот плоттвист'],
    ['😳', 'flushed', 'покраснел шок стыд'],
    ['🥵', 'hot_face', 'жарко горячо'],
    ['🥶', 'cold_face', 'холодно замёрз лёд мороз'],
    ['😱', 'scream', 'ужас крик кошмар страх'],
    ['😨', 'fearful', 'испуг страшно'],
    ['😰', 'cold_sweat', 'холодный пот паника'],
    ['😥', 'disappointed_relieved', 'облегчение печаль'],
    ['😓', 'sweat', 'устал пот тяжко'],
    ['🤗', 'hugging_face', 'обнимашки обнять'],
    ['🤔', 'thinking', 'думаю хм размышляю загадка'],
    ['🫣', 'face_with_peeking_eye', 'подглядываю страшно любопытно'],
    ['🤭', 'face_with_hand_over_mouth', 'хихи ой секрет'],
    ['🫡', 'saluting_face', 'честь салют есть сэр уважение f'],
    ['🤫', 'shushing_face', 'тихо тсс секрет тайна'],
    ['🤥', 'lying_face', 'ложь враньё блеф обман'],
    ['😶', 'no_mouth', 'молчу без слов'],
    ['😐', 'neutral_face', 'покерфейс нейтрально без эмоций'],
    ['😑', 'expressionless', 'никак пустой взгляд'],
    ['😬', 'grimacing', 'гримаса ой неловко кринж'],
    ['🙄', 'rolling_eyes', 'закатил глаза ну да конечно'],
    ['😯', 'hushed', 'ого удивление'],
    ['😦', 'frowning', 'огорчён удивлён'],
    ['😮', 'open_mouth', 'вау рот открыт'],
    ['😲', 'astonished', 'изумление потрясение'],
    ['🥱', 'yawning_face', 'зеваю скучно спать'],
    ['😴', 'sleeping', 'сплю сон отдых привал'],
    ['🤤', 'drooling_face', 'слюнки текут хочу лут'],
    ['😵', 'dizzy_face', 'нокаут головокружение оглушён'],
    ['🤐', 'zipper_mouth_face', 'рот на замок молчу спойлер'],
    ['🥴', 'woozy_face', 'пьяный похмелье кривой'],
    ['🤢', 'nauseated_face', 'тошнит яд отравление фу'],
    ['🤮', 'face_vomiting', 'рвота фу гадость'],
    ['🤧', 'sneezing_face', 'болею чих простуда'],
    ['🤒', 'face_with_thermometer', 'температура болен'],
    ['🤕', 'face_with_head_bandage', 'ранен бинт травма урон'],
    ['🤑', 'money_mouth_face', 'деньги золото жадность богатство'],
    ['🤠', 'cowboy', 'ковбой шляпа иха'],
    ['😈', 'smiling_imp', 'чёртик злодей коварный мастер гм'],
    ['👿', 'imp', 'демон злой бес гнев'],
    ['👹', 'japanese_ogre', 'огр они чудовище маска'],
    ['👺', 'japanese_goblin', 'гоблин тэнгу'],
    ['🤡', 'clown', 'клоун цирк шут бард'],
    ['💩', 'poop', 'какашка провал крит промах'],
    ['👻', 'ghost', 'призрак привидение бу нежить'],
    ['💀', 'skull', 'череп смерть труп нежить крит мёртв'],
    ['☠️', 'skull_and_crossbones', 'пират яд смертельно опасность'],
    ['👽', 'alien', 'пришелец чужой космос'],
    ['🤖', 'robot', 'робот автоматоны голем'],
    ['🎃', 'jack_o_lantern', 'тыква хэллоуин'],
    ['😺', 'smiley_cat', 'кот улыбка котик'],
    ['😹', 'joy_cat', 'кот смеётся'],
    ['😻', 'heart_eyes_cat', 'кот влюблён'],
    ['🙀', 'scream_cat', 'кот в ужасе'],
    ['😿', 'crying_cat_face', 'кот плачет'],
    ['🙈', 'see_no_evil', 'не вижу стыд спрятался'],
    ['🙉', 'hear_no_evil', 'не слышу'],
    ['🙊', 'speak_no_evil', 'не скажу ой проболтался'],
  ],
  people: [
    ['👍', 'thumbsup', 'лайк класс палец вверх да одобряю', 1],
    ['👎', 'thumbsdown', 'дизлайк палец вниз нет против', 1],
    ['👌', 'ok_hand', 'ок отлично идеально', 1],
    ['🤌', 'pinched_fingers', 'шедевр по-итальянски прекрасно', 1],
    ['✌️', 'v', 'мир победа виктория два', 1],
    ['🤞', 'crossed_fingers', 'удача скрестил пальцы бросок кубов', 1],
    ['🤟', 'love_you_gesture', 'рок люблю жест', 1],
    ['🤘', 'metal', 'рок металл круто коза', 1],
    ['🤙', 'call_me', 'шака позвони бро', 1],
    ['👈', 'point_left', 'налево указатель', 1],
    ['👉', 'point_right', 'направо вот туда', 1],
    ['👆', 'point_up_2', 'вверх вот это выше', 1],
    ['👇', 'point_down', 'вниз ниже', 1],
    ['☝️', 'point_up', 'внимание идея факт кстати', 1],
    ['✋', 'raised_hand', 'стоп дай пять рука', 1],
    ['🤚', 'raised_back_of_hand', 'ладонь стоп', 1],
    ['👋', 'wave', 'привет пока машу', 1],
    ['👏', 'clap', 'аплодисменты браво хлопаю молодец', 1],
    ['🙌', 'raised_hands', 'ура слава победа хвала', 1],
    ['🫶', 'heart_hands', 'сердце руками любовь спасибо', 1],
    ['👐', 'open_hands', 'объятия открытые руки', 1],
    ['🙏', 'pray', 'пожалуйста спасибо молитва жрец клерик', 1],
    ['🤝', 'handshake', 'сделка договор союз рукопожатие'],
    ['💪', 'muscle', 'сила мощь качок варвар воин', 1],
    ['👊', 'punch', 'кулак удар брофист', 1],
    ['✊', 'fist', 'кулак сопротивление вперёд', 1],
    ['✍️', 'writing_hand', 'пишу заметка летопись автор', 1],
    ['💅', 'nail_care', 'маникюр пафос стиль королева', 1],
    ['👀', 'eyes', 'глаза смотрю слежу интересно спойлер'],
    ['👁️', 'eye', 'око глаз наблюдение всевидящее'],
    ['🧠', 'brain', 'мозг интеллект гений план бигбрейн'],
    ['🫀', 'anatomical_heart', 'сердце орган кровь'],
    ['🦴', 'bone', 'кость скелет нежить'],
    ['🦷', 'tooth', 'зуб клык'],
    ['👅', 'tongue', 'язык'],
    ['👄', 'lips', 'губы поцелуй'],
    ['🗣️', 'speaking_head', 'говорю кричу речь бард'],
    ['👤', 'bust_in_silhouette', 'силуэт персонаж тень незнакомец'],
    ['👥', 'busts_in_silhouette', 'группа партия отряд люди'],
    ['🫂', 'people_hugging', 'объятия поддержка'],
    ['🧙', 'mage', 'маг волшебник чародей колдун', 1],
    ['🧝', 'elf', 'эльф фэнтези', 1],
    ['🧛', 'vampire', 'вампир граф кровь', 1],
    ['🧟', 'zombie', 'зомби нежить'],
    ['🧚', 'fairy', 'фея дух магия', 1],
    ['🧜', 'merperson', 'русалка тритон море', 1],
    ['🧞', 'genie', 'джинн желание магия'],
    ['🦸', 'superhero', 'герой плащ защитник', 1],
    ['🦹', 'supervillain', 'злодей антагонист босс', 1],
    ['🥷', 'ninja', 'ниндзя плут разбойник ассасин стелс', 1],
    ['🕵️', 'detective', 'детектив сыщик расследование', 1],
    ['🤴', 'prince', 'принц знать король', 1],
    ['👸', 'princess', 'принцесса королева', 1],
    ['🤷', 'shrug', 'пожимаю плечами не знаю хз', 1],
    ['🤦', 'facepalm', 'фейспалм рукалицо о боже', 1],
    ['💃', 'dancer', 'танец праздник бард', 1],
    ['🕺', 'man_dancing', 'танцор веселье', 1],
  ],
  fantasy: [
    ['⚔️', 'crossed_swords', 'мечи бой битва сражение дуэль пвп'],
    ['🗡️', 'dagger', 'кинжал клинок плут удар спина'],
    ['🛡️', 'shield', 'щит защита броня паладин танк'],
    ['🏹', 'bow_and_arrow', 'лук стрела лучник следопыт охотник'],
    ['🪓', 'axe', 'топор секира варвар гном'],
    ['🔨', 'hammer', 'молот кузнец крафт'],
    ['⛏️', 'pick', 'кирка шахта дворф добыча'],
    ['🪃', 'boomerang', 'бумеранг метательное'],
    ['💣', 'bomb', 'бомба взрыв алхимик'],
    ['🧨', 'firecracker', 'динамит петарда взрыв'],
    ['🪄', 'magic_wand', 'волшебная палочка магия каст заклинание'],
    ['🔮', 'crystal_ball', 'хрустальный шар пророчество гадание магия'],
    ['🧿', 'nazar_amulet', 'амулет оберег талисман око'],
    ['📿', 'prayer_beads', 'чётки реликвия монах жрец'],
    ['🧪', 'test_tube', 'зелье пробирка алхимия яд хилка'],
    ['⚗️', 'alembic', 'алхимия перегонка лаборатория'],
    ['📜', 'scroll', 'свиток контракт квест задание лор'],
    ['📖', 'open_book', 'книга гримуар история лор статья'],
    ['📚', 'books', 'библиотека знания книги'],
    ['📕', 'closed_book', 'том дневник'],
    ['🕯️', 'candle', 'свеча темнота ритуал атмосфера'],
    ['🏮', 'izakaya_lantern', 'фонарь свет ночь'],
    ['🔦', 'flashlight', 'фонарик поиск'],
    ['🔥', 'fire', 'огонь пламя фаербол круто жара топ'],
    ['💥', 'boom', 'взрыв крит урон бабах'],
    ['⚡', 'zap', 'молния гром шок скорость магия'],
    ['✨', 'sparkles', 'магия искры чудо красиво блеск'],
    ['💫', 'dizzy', 'звезда оглушение магия'],
    ['☄️', 'comet', 'комета метеор катастрофа'],
    ['🎲', 'game_die', 'кубик куб д20 бросок нри удача'],
    ['🎯', 'dart', 'цель меткость в яблочко крит'],
    ['♟️', 'chess_pawn', 'шахматы тактика стратегия интрига'],
    ['🃏', 'black_joker', 'джокер карта судьба таро удача'],
    ['🎭', 'performing_arts', 'театр маски ролеплей отыгрыш драма'],
    ['🎵', 'musical_note', 'нота музыка бард песня'],
    ['🎶', 'notes', 'музыка мелодия бард'],
    ['🎸', 'guitar', 'гитара лютня бард рок'],
    ['🎺', 'trumpet', 'труба горн тревога битва'],
    ['🎻', 'violin', 'скрипка грусть бард'],
    ['🥁', 'drum', 'барабан марш бой'],
    ['👑', 'crown', 'корона король королева власть император'],
    ['💎', 'gem', 'кристалл алмаз сокровище лут артефакт'],
    ['💍', 'ring', 'кольцо артефакт свадьба власть'],
    ['💰', 'moneybag', 'золото монеты мешок лут богатство'],
    ['🪙', 'coin', 'монета золото плата'],
    ['🗝️', 'key2', 'старый ключ тайна замок подземелье'],
    ['🔑', 'key', 'ключ доступ разгадка'],
    ['🔒', 'lock', 'замок закрыто секрет'],
    ['🔓', 'unlock', 'открыто взлом'],
    ['🧭', 'compass', 'компас путь путешествие исследование'],
    ['🗺️', 'map', 'карта мир маршрут экспедиция'],
    ['⏳', 'hourglass_flowing_sand', 'песочные часы время таймер ждём'],
    ['⚖️', 'scales', 'весы закон баланс правосудие суд'],
    ['⛓️', 'chains', 'цепи плен тюрьма окова'],
    ['🩸', 'drop_of_blood', 'кровь рана урон вампир жертва'],
    ['⚰️', 'coffin', 'гроб смерть похороны вампир'],
    ['🪦', 'headstone', 'надгробие могила rip помянем смерть'],
    ['⚱️', 'urn', 'урна прах'],
    ['🏆', 'trophy', 'кубок победа трофей лучший мвп'],
    ['🥇', 'first_place', 'первое место золото победа'],
    ['🎖️', 'military_medal', 'орден медаль подвиг'],
    ['🎀', 'ribbon', 'бант подарок'],
    ['🎁', 'gift', 'подарок сюрприз лут'],
    ['🎉', 'tada', 'хлопушка праздник ура победа поздравляю'],
    ['🎊', 'confetti_ball', 'конфетти праздник'],
  ],
  nature: [
    ['🐉', 'dragon', 'дракон ящер фэнтези босс'],
    ['🐲', 'dragon_face', 'голова дракона'],
    ['🦄', 'unicorn', 'единорог магия'],
    ['🐺', 'wolf', 'волк оборотень стая'],
    ['🦊', 'fox', 'лиса хитрость кицунэ'],
    ['🐱', 'cat', 'кот кошка котик мяу'],
    ['🐈‍⬛', 'black_cat', 'чёрный кот фамильяр ведьма удача'],
    ['🦁', 'lion', 'лев король храбрость'],
    ['🐯', 'tiger', 'тигр зверь'],
    ['🐻', 'bear', 'медведь друид сила'],
    ['🦌', 'deer', 'олень лес дух'],
    ['🐴', 'horse', 'конь лошадь скакун'],
    ['🐗', 'boar', 'кабан зверь'],
    ['🦇', 'bat', 'летучая мышь вампир пещера'],
    ['🦉', 'owl', 'сова мудрость ночь фамильяр'],
    ['🦅', 'eagle', 'орёл сокол полёт'],
    ['🐦‍⬛', 'black_bird', 'ворон птица вестник'],
    ['🐍', 'snake', 'змея яд предатель коварство'],
    ['🦎', 'lizard', 'ящерица кобольд'],
    ['🐸', 'frog', 'лягушка жаба пепе'],
    ['🕷️', 'spider', 'паук дроу подземелье ловушка'],
    ['🕸️', 'spider_web', 'паутина заброшенный'],
    ['🦂', 'scorpion', 'скорпион яд пустыня'],
    ['🐙', 'octopus', 'осьминог кракен ктулху бездна'],
    ['🦈', 'shark', 'акула море хищник'],
    ['🐋', 'whale', 'кит океан'],
    ['🦋', 'butterfly', 'бабочка фея'],
    ['🐝', 'bee', 'пчела улей'],
    ['🐾', 'feet', 'лапы следы зверь'],
    ['🌲', 'evergreen_tree', 'лес ёлка тайга'],
    ['🌳', 'deciduous_tree', 'дерево роща дуб друид'],
    ['🍄', 'mushroom', 'гриб лес споры'],
    ['🌹', 'rose', 'роза романтика красота'],
    ['🥀', 'wilted_rose', 'увядшая роза грусть трагедия'],
    ['🌺', 'hibiscus', 'цветок'],
    ['🍀', 'four_leaf_clover', 'клевер удача везение'],
    ['🌿', 'herb', 'трава алхимия зелень'],
    ['🍂', 'fallen_leaf', 'осень лист'],
    ['☀️', 'sunny', 'солнце свет день'],
    ['🌙', 'crescent_moon', 'луна месяц ночь тень'],
    ['🌕', 'full_moon', 'полнолуние оборотень ночь'],
    ['⭐', 'star', 'звезда избранное классно'],
    ['🌟', 'star2', 'сияющая звезда супер'],
    ['🌈', 'rainbow', 'радуга'],
    ['☁️', 'cloud', 'облако туча'],
    ['⛈️', 'thunder_cloud_rain', 'гроза буря шторм'],
    ['❄️', 'snowflake', 'снежинка лёд холод зима'],
    ['🌊', 'ocean', 'волна море океан шторм'],
    ['🌪️', 'cloud_tornado', 'торнадо ураган вихрь'],
  ],
  food: [
    ['🍺', 'beer', 'пиво эль таверна кружка'],
    ['🍻', 'beers', 'чокаемся таверна тост выпьем'],
    ['🍷', 'wine_glass', 'вино бокал бал вампир'],
    ['🥂', 'champagne_glass', 'шампанское тост праздник'],
    ['🥃', 'tumbler_glass', 'виски ром крепкое'],
    ['🍸', 'cocktail', 'коктейль напиток'],
    ['☕', 'coffee', 'кофе бодрость утро'],
    ['🍵', 'tea', 'чай отдых спокойствие'],
    ['🍖', 'meat_on_bone', 'мясо кость пир еда'],
    ['🍗', 'poultry_leg', 'курица ножка таверна'],
    ['🥩', 'cut_of_meat', 'стейк мясо'],
    ['🍞', 'bread', 'хлеб паёк'],
    ['🧀', 'cheese', 'сыр мышь'],
    ['🍲', 'stew', 'похлёбка суп рагу котелок'],
    ['🍕', 'pizza', 'пицца посиделки'],
    ['🍔', 'hamburger', 'бургер еда'],
    ['🍎', 'apple', 'яблоко плод'],
    ['🍇', 'grapes', 'виноград'],
    ['🍓', 'strawberry', 'клубника'],
    ['🍰', 'cake', 'торт сладость праздник'],
    ['🍪', 'cookie', 'печенье печенька'],
    ['🍿', 'popcorn', 'попкорн смотрю драма интересно'],
    ['🧂', 'salt', 'соль сгорел обида бомбит'],
    ['🌶️', 'hot_pepper', 'перец остро горячо'],
  ],
  travel: [
    ['🏰', 'european_castle', 'замок крепость столица цитадель'],
    ['🏯', 'japanese_castle', 'пагода восточный замок'],
    ['🏛️', 'classical_building', 'храм сенат руины античность'],
    ['⛪', 'church', 'церковь собор храм'],
    ['🕌', 'mosque', 'мечеть восток'],
    ['🏚️', 'house_abandoned', 'руины заброшка дом'],
    ['🏠', 'house', 'дом таверна жилище'],
    ['⛺', 'tent', 'лагерь палатка привал поход'],
    ['🏕️', 'camping', 'привал кемпинг лес'],
    ['🔥', 'campfire_alt', 'костёр огонь'],
    ['⛰️', 'mountain', 'горы хребет скалы'],
    ['🏔️', 'mountain_snow', 'снежные горы вершина'],
    ['🌋', 'volcano', 'вулкан лава катастрофа'],
    ['🏝️', 'island', 'остров море сокровища'],
    ['🏜️', 'desert', 'пустыня пески'],
    ['⛵', 'sailboat', 'корабль парус плавание'],
    ['⚓', 'anchor', 'якорь порт моряк пират'],
    ['🌌', 'milky_way', 'космос звёзды астрал план'],
    ['🌃', 'night_with_stars', 'ночной город'],
    ['🌉', 'bridge_at_night', 'мост ночь'],
    ['🌅', 'sunrise', 'рассвет утро начало'],
    ['🌆', 'city_dusk', 'закат вечер'],
  ],
  symbols: [
    ['❤️', 'heart', 'сердце любовь лайк обожаю'],
    ['🧡', 'orange_heart', 'оранжевое сердце'],
    ['💛', 'yellow_heart', 'жёлтое сердце золото'],
    ['💚', 'green_heart', 'зелёное сердце'],
    ['💙', 'blue_heart', 'синее сердце'],
    ['💜', 'purple_heart', 'фиолетовое сердце магия'],
    ['🖤', 'black_heart', 'чёрное сердце тьма готика'],
    ['🤍', 'white_heart', 'белое сердце свет'],
    ['🤎', 'brown_heart', 'коричневое сердце'],
    ['💔', 'broken_heart', 'разбитое сердце боль драма предательство'],
    ['❤️‍🔥', 'heart_on_fire', 'пылающее сердце страсть огонь любовь'],
    ['💖', 'sparkling_heart', 'сияющее сердце'],
    ['💘', 'cupid', 'стрела амура влюблённость'],
    ['💯', '100', 'сто процентов база факт идеально'],
    ['✅', 'white_check_mark', 'готово да галочка выполнено квест'],
    ['❌', 'x', 'нет крест отмена провал'],
    ['❓', 'question', 'вопрос непонятно загадка'],
    ['❗', 'exclamation', 'важно внимание срочно квест'],
    ['‼️', 'bangbang', 'очень важно срочно'],
    ['⁉️', 'interrobang', 'что серьёзно wtf'],
    ['⚠️', 'warning', 'опасно предупреждение ловушка'],
    ['🚫', 'no_entry_sign', 'запрет нельзя'],
    ['💤', 'zzz', 'сон скучно сплю'],
    ['💢', 'anger', 'злость жилка раздражение'],
    ['💬', 'speech_balloon', 'реплика диалог обсуждение'],
    ['💭', 'thought_balloon', 'мысль идея'],
    ['🔔', 'bell', 'колокольчик уведомление тревога'],
    ['📌', 'pushpin', 'закрепить важно метка'],
    ['💡', 'bulb', 'идея эврика озарение план'],
    ['🔎', 'mag_right', 'поиск улика расследование'],
    ['♻️', 'recycle', 'повтор цикл'],
    ['♾️', 'infinity', 'бесконечность вечность'],
    ['➕', 'heavy_plus_sign', 'плюс добавить согласен'],
    ['➖', 'heavy_minus_sign', 'минус'],
    ['🔺', 'small_red_triangle', 'вверх'],
    ['🔻', 'small_red_triangle_down', 'вниз'],
    ['🔴', 'red_circle', 'красный'],
    ['🟠', 'orange_circle', 'оранжевый'],
    ['🟡', 'yellow_circle', 'жёлтый'],
    ['🟢', 'green_circle', 'зелёный'],
    ['🔵', 'blue_circle', 'синий'],
    ['🟣', 'purple_circle', 'фиолетовый'],
    ['⚫', 'black_circle', 'чёрный'],
    ['⚪', 'white_circle', 'белый'],
  ],
  flags: [
    ['🏳️', 'white_flag', 'белый флаг сдаюсь мир'],
    ['🏴', 'black_flag', 'чёрный флаг'],
    ['🏴‍☠️', 'pirate_flag', 'пиратский флаг весёлый роджер'],
    ['🏁', 'checkered_flag', 'финиш гонка завершено'],
    ['🚩', 'triangular_flag_on_post', 'красный флаг редфлаг тревога'],
    ['🎌', 'crossed_flags', 'флаги союз'],
    ['🏳️‍🌈', 'rainbow_flag', 'радужный флаг'],
  ],
}

// Build deduplicated flat list (skipping any accidental duplicate hex like fire/campfire_alt)
const seenHex = new Set<string>()
const catalog: StandardEmoji[] = []
for (const cat of EMOJI_CATEGORIES) {
  for (const [char, slug, ru, skin] of RAW_BY_CAT[cat.id]) {
    const hex = twemojiHex(char)
    if (seenHex.has(hex)) continue
    seenHex.add(hex)
    const firstWord = ru.split(/\s+/)[0] ?? slug
    const title = firstWord.charAt(0).toUpperCase() + firstWord.slice(1)
    catalog.push({
      char,
      hex,
      key: `u_${hex}`,
      slug,
      title,
      search: `${slug} ${slug.replace(/_/g, ' ')} ${ru}`.toLowerCase().replace(/ё/g, 'е'),
      category: cat.id,
      ...(skin ? { skin: true } : {}),
    })
  }
}

export const STANDARD_EMOJIS: readonly StandardEmoji[] = catalog

export const STANDARD_BY_HEX = new Map<string, StandardEmoji>(STANDARD_EMOJIS.map((e) => [e.hex, e]))
export const STANDARD_BY_KEY = new Map<string, StandardEmoji>(STANDARD_EMOJIS.map((e) => [e.key, e]))

/** Looks up a standard emoji by its reaction key (`u_<hex>`), also matching skin-toned variants to their base metadata. */
export function lookupStandardEmoji(key: string): { hex: string; char: string; slug: string; title: string } | null {
  if (!key.startsWith('u_')) return null
  const hex = key.slice(2).toLowerCase()
  if (!/^[0-9a-f]+(?:-[0-9a-f]+)*$/.test(hex)) return null
  const exact = STANDARD_BY_HEX.get(hex)
  if (exact) return exact
  // Strip Fitzpatrick skin-tone modifier (1f3fb..1f3ff) to find base label/shortcode
  const baseHex = hex.split('-').filter((p) => !/^1f3f[b-f]$/.test(p)).join('-')
  const base = STANDARD_BY_HEX.get(baseHex)
  const char = hexToUnicode(hex)
  return {
    hex,
    char: char || base?.char || '❔',
    slug: base?.slug ?? hex,
    title: base?.title ?? (char || hex),
  }
}

/** Searches standard emojis by Russian keywords, English shortcode, or raw Unicode character. */
export function searchStandardEmojis(query: string): StandardEmoji[] {
  const clean = query.trim().toLowerCase().replace(/^:+|:+$/g, '').replace(/ё/g, 'е')
  if (!clean) return [...STANDARD_EMOJIS]
  const tokens = clean.split(/\s+/).filter(Boolean)
  return STANDARD_EMOJIS.filter((e) => {
    if (e.char === query.trim()) return true
    return tokens.every((t) => e.search.includes(t))
  })
}

/** Quick-react starter presets shown as convenience shortcuts. */
export const QUICK_REACTION_KEYS = ['u_1f44d', 'u_2764', 'u_1f525', 'u_1f602', 'u_1f480', 'u_2694', 'u_1f440', 'u_1f3b2'] as const
