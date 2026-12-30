import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mp = vi.hoisted(() => ({
  init: vi.fn(), track: vi.fn(), identify: vi.fn(), reset: vi.fn(),
  get_property: vi.fn(), people: { set: vi.fn(), delete_user: vi.fn() },
}))
vi.mock('mixpanel-browser/src/loaders/loader-module-core', () => ({ default: mp }))

async function loadWith(token: string) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_MIXPANEL_TOKEN', token)
  return import('@/lib/analytics')
}

describe('Mixpanel analytics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mp.track.mockReset()
    mp.get_property.mockReturnValue(undefined)
    const store = new Map<string, string>()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

  it('does nothing without a token', async () => {
    const a = await loadWith('')
    await a.track('Page Viewed')
    expect(mp.init).not.toHaveBeenCalled()
  })

  it('starts once, with click capture, recording and full URLs off', async () => {
    const a = await loadWith('tok')
    await a.track('Page Viewed', { path: '/' })
    await a.track('Page Viewed', { path: '/booked' })
    expect(mp.init).toHaveBeenCalledTimes(1)
    expect(mp.init.mock.calls[0][1]).toMatchObject({
      autocapture: false, track_pageview: false, record_sessions_percent: 0,
    })
    expect(mp.init.mock.calls[0][1].property_blacklist).toContain('$current_url')
    expect(mp.track).toHaveBeenCalledTimes(2)
  })

  it('records each sign-in once and tells sign-ups from logins', async () => {
    const a = await loadWith('tok')
    const user = { id: 'u1', email: 'a@b.co', name: 'A', loginAt: 1, isNewUser: true }
    await a.identifyUser(user)
    await a.identifyUser(user)
    await a.identifyUser({ ...user, loginAt: 2, isNewUser: false })
    expect(mp.track.mock.calls.map((c) => c[0])).toEqual(['Signed Up', 'Logged In'])
    expect(mp.people.set).toHaveBeenCalledWith({ $email: 'a@b.co', $name: 'A' })
  })

  it('separates two people who share a browser', async () => {
    const a = await loadWith('tok')
    mp.get_property.mockReturnValue('u1')
    await a.identifyUser({ id: 'u2' })
    expect(mp.reset).toHaveBeenCalledTimes(1)
    await a.forgetUser()
    expect(mp.reset).toHaveBeenCalledTimes(2)
  })

  it('never throws when Mixpanel fails', async () => {
    const a = await loadWith('tok')
    mp.track.mockImplementation(() => { throw new Error('boom') })
    await expect(a.track('Page Viewed')).resolves.toBeUndefined()
  })

  it('hides ids and tokens in paths, skips prospect pages, and ignores the demo user', async () => {
    const a = await loadWith('tok')
    expect(a.cleanPath('/campaigns/cmy74awfi0000tupc1x9oeifz')).toBe('/campaigns/[id]')
    expect(a.cleanPath('/leads/linkedin-finder')).toBe('/leads/linkedin-finder')
    expect(a.isTrackedPath('/meet/someone')).toBe(false)
    expect(a.isTrackedPath('/share/dashboard/x')).toBe(false)
    expect(a.isTrackedPath('/meetings')).toBe(true)
    expect(a.realUser({ id: 'x', email: 'demo@booked.agent' })).toBeNull()
    expect(a.realUser({ id: 'x', email: 'real@user.com' })?.id).toBe('x')
  })
})
