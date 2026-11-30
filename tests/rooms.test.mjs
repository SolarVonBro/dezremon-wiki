// Unit tests for music room timing, autoNext loop logic, and IP/region video availability checks.
import assert from 'node:assert/strict'
import { expectedTime, itemEnd, trackLoopsLocally, trackRel } from '../src/components/rooms/timing.ts'
import { checkVideoAvailability, countryName, isCountryBlocked, unavailHeadline, unavailShort } from '../src/components/rooms/availability.ts'
import { isoDuration, parseYouTube } from '../src/components/rooms/youtube.ts'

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

console.log('room timing & autoNext')
test('trackLoopsLocally respects loop mode and autoNext', () => {
  assert.equal(trackLoopsLocally({ loop: 'one', autoNext: true }, 3), true)
  assert.equal(trackLoopsLocally({ loop: 'one', autoNext: false }, 3), true)
  assert.equal(trackLoopsLocally({ loop: 'all', autoNext: true }, 1), true)
  assert.equal(trackLoopsLocally({ loop: 'all', autoNext: undefined }, 1), true)
  assert.equal(trackLoopsLocally({ loop: 'all', autoNext: false }, 1), false)
  assert.equal(trackLoopsLocally({ loop: 'all', autoNext: true }, 2), false)
  assert.equal(trackLoopsLocally({ loop: 'off', autoNext: true }, 1), false)
})

test('trackRel does not jump forward while local serverTimestamp write is pending', () => {
  const item = { id: 'i1', videoId: 'dQw4w9WgXcQ', title: 'T', duration: 200, addedBy: 'u', addedByName: 'U' }
  assert.equal(trackRel({ playing: true, position: 15, at: 1000, pendingAt: true }, item, 25000), 15)
  assert.equal(trackRel({ playing: true, position: 15, at: 1000, pendingAt: false }, item, 11000), 25)
  assert.equal(trackRel({ playing: false, position: 15, at: 1000, pendingAt: false }, item, 11000), 15)
})

test('expectedTime wraps inside interval only when looping', () => {
  const item = { id: 'i1', videoId: 'dQw4w9WgXcQ', title: 'T', duration: 100, addedBy: 'u', addedByName: 'U', start: 10, end: 60 }
  assert.equal(itemEnd(item, 100), 60)
  // elapsed 70s inside 50s interval [10, 60): wrapped = 10 + 20 = 30
  assert.equal(expectedTime({ playing: true, position: 0, at: 0 }, item, 100, 70000, true), 30)
  assert.equal(expectedTime({ playing: true, position: 0, at: 0 }, item, 100, 70000, false), 80)
})

console.log('video region availability')
const blockedRu = { exists: true, embeddable: true, ageRestricted: false, blocked: ['RU', 'BY'], duration: 180 }
const onlyUs = { exists: true, embeddable: true, ageRestricted: false, allowed: ['US', 'CA'], duration: 180 }
const noEmbed = { exists: true, embeddable: false, ageRestricted: false, duration: 180 }
const deleted = { exists: false, embeddable: false, ageRestricted: false, duration: 0 }

test('isCountryBlocked handles blocked and allowed lists case-insensitively', () => {
  assert.equal(isCountryBlocked(blockedRu, 'ru'), true)
  assert.equal(isCountryBlocked(blockedRu, 'RU'), true)
  assert.equal(isCountryBlocked(blockedRu, 'NL'), false)
  assert.equal(isCountryBlocked(onlyUs, 'US'), false)
  assert.equal(isCountryBlocked(onlyUs, 'DE'), true)
  assert.equal(isCountryBlocked(blockedRu, null), false)
})

test('checkVideoAvailability flags geo-restricted, non-embeddable, deleted, and ytBlocked users', () => {
  const r1 = checkVideoAvailability('vid1', blockedRu, { country: 'RU', failedVideos: {}, okVideos: [], ytBlocked: false })
  assert.equal(r1?.reason, 'geo')
  assert.equal(r1?.country, 'RU')
  assert.ok(unavailHeadline(r1).includes(countryName('RU')))

  assert.equal(checkVideoAvailability('vid1', blockedRu, { country: 'NL', failedVideos: {}, okVideos: [], ytBlocked: false }), null)

  const r2 = checkVideoAvailability('vid2', onlyUs, { country: 'DE', failedVideos: {}, okVideos: [], ytBlocked: false })
  assert.equal(r2?.reason, 'geo')
  assert.equal(checkVideoAvailability('vid2', onlyUs, { country: 'US', failedVideos: {}, okVideos: [], ytBlocked: false }), null)

  assert.equal(checkVideoAvailability('vid3', noEmbed, { country: 'US', failedVideos: {}, okVideos: [], ytBlocked: false })?.reason, 'embed')
  assert.equal(checkVideoAvailability('vid4', deleted, { country: 'US', failedVideos: {}, okVideos: [], ytBlocked: false })?.reason, 'deleted')
  assert.equal(checkVideoAvailability('vid1', blockedRu, { country: 'NL', failedVideos: {}, okVideos: [], ytBlocked: true })?.reason, 'yt_blocked')
})

test('runtime player errors report unavailability even without API metadata', () => {
  const e150NoMeta = checkVideoAvailability('vidX', undefined, { country: 'RU', failedVideos: { vidX: 150 }, okVideos: [], ytBlocked: false })
  assert.equal(e150NoMeta?.reason, 'embed')
  assert.equal(e150NoMeta?.code, 150)

  // With API metadata confirming embeddable=true, error 150 maps to geo restriction
  const e150EmbedOk = checkVideoAvailability('vidX', { exists: true, embeddable: true, ageRestricted: false, duration: 120 }, { country: 'RU', failedVideos: { vidX: 150 }, okVideos: [], ytBlocked: false })
  assert.equal(e150EmbedOk?.reason, 'geo')

  const e100 = checkVideoAvailability('vidX', undefined, { country: 'NL', failedVideos: { vidX: 100 }, okVideos: [], ytBlocked: false })
  assert.equal(e100?.reason, 'deleted')
  assert.ok(unavailShort(e100).length > 0)
})

test('verified playable videos clear false-positive IP geo-block (split-tunnel YouTube proxy)', () => {
  assert.equal(checkVideoAvailability('vid1', blockedRu, { country: 'RU', failedVideos: {}, okVideos: ['vid1'], ytBlocked: false }), null)
  // But an explicit runtime error still overrides okVideos
  assert.equal(checkVideoAvailability('vid1', blockedRu, { country: 'RU', failedVideos: { vid1: 150 }, okVideos: ['vid1'], ytBlocked: false })?.reason, 'geo')
})

console.log('youtube helpers')
test('parseYouTube and isoDuration work cleanly', () => {
  assert.deepEqual(parseYouTube('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), { videoId: 'dQw4w9WgXcQ', listId: undefined })
  assert.deepEqual(parseYouTube('https://youtu.be/dQw4w9WgXcQ?list=PL1234567890'), { videoId: 'dQw4w9WgXcQ', listId: 'PL1234567890' })
  assert.equal(isoDuration('PT3M45S'), 225)
  assert.equal(isoDuration('PT1H2M3S'), 3723)
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
