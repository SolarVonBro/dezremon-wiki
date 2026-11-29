// Unit tests for external URL validation/labeling (src/data/urls.ts) and character playlist field definition.
import assert from 'node:assert/strict'
import { safeHttpUrl, urlLabel } from '../src/data/urls.ts'
import { BUILTIN_TYPES } from '../src/model/entityTypes.ts'

let passed = 0
let failed = 0
function test(name, fn) {
  try {
    fn()
    passed++
    console.log('  ✓', name)
  } catch (e) {
    failed++
    console.error('  ✗', name, '\n     ', e?.message ?? e)
  }
}

console.log('safeHttpUrl')
test('accepts http and https URLs including YouTube playlists', () => {
  assert.equal(
    safeHttpUrl('https://www.youtube.com/playlist?list=PL1234567890'),
    'https://www.youtube.com/playlist?list=PL1234567890',
  )
  assert.equal(
    safeHttpUrl('  http://youtu.be/dQw4w9WgXcQ?si=abc  '),
    'http://youtu.be/dQw4w9WgXcQ?si=abc',
  )
})

test('auto-prepends https:// to bare domains', () => {
  assert.equal(
    safeHttpUrl('youtube.com/playlist?list=PLabc'),
    'https://youtube.com/playlist?list=PLabc',
  )
  assert.equal(
    safeHttpUrl('open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  )
})

test('rejects empty, invalid, and non-http(s) schemes', () => {
  assert.equal(safeHttpUrl(''), null)
  assert.equal(safeHttpUrl('   '), null)
  assert.equal(safeHttpUrl(null), null)
  assert.equal(safeHttpUrl(undefined), null)
  assert.equal(safeHttpUrl('not a link'), null)
  assert.equal(safeHttpUrl('youtube'), null)
  assert.equal(safeHttpUrl('https://justword'), null)
  assert.equal(safeHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeHttpUrl('data:text/html,<h1>hi</h1>'), null)
  assert.equal(safeHttpUrl('mailto:user@example.com'), null)
})

console.log('urlLabel')
test('formats well-known music and video services cleanly', () => {
  assert.equal(urlLabel('https://www.youtube.com/playlist?list=PL123'), 'YouTube')
  assert.equal(urlLabel('https://m.youtube.com/playlist?list=PL123'), 'YouTube')
  assert.equal(urlLabel('https://youtu.be/dQw4w9WgXcQ'), 'YouTube')
  assert.equal(urlLabel('https://music.youtube.com/playlist?list=PL123'), 'YouTube Music')
  assert.equal(urlLabel('https://open.spotify.com/playlist/123'), 'Spotify')
  assert.equal(urlLabel('https://music.yandex.ru/users/u/playlists/1'), 'Яндекс Музыка')
  assert.equal(urlLabel('https://music.apple.com/ru/playlist/foo/pl.1'), 'Apple Music')
  assert.equal(urlLabel('https://soundcloud.com/user/sets/mix'), 'SoundCloud')
  assert.equal(urlLabel('https://artist.bandcamp.com/album/theme'), 'Bandcamp')
})

test('falls back to clean host for other domains', () => {
  assert.equal(urlLabel('https://www.example.org/playlists/hero'), 'example.org')
  assert.equal(urlLabel('https://audio.custom-host.net/track/1'), 'audio.custom-host.net')
})

console.log('character playlist field')
test('character entity definition includes playlist URL field at the end', () => {
  const charDef = BUILTIN_TYPES.find((t) => t.key === 'character')
  assert.ok(charDef, 'character type exists')
  const field = charDef.fields.at(-1)
  assert.ok(field, 'last field exists')
  assert.equal(field.key, 'playlist')
  assert.equal(field.label, 'Плейлист')
  assert.equal(field.kind, 'url')
  assert.equal(field.icon, 'list-music')
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
