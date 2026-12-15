// OutreachAI for LinkedIn (v2.0) — Content Script
// - Accurate 2026 LinkedIn Name + Company + Role scraper merged with OutreachAI DB
// - Zero second login & zero API key prompt (Cloud AI via background service worker)
// - Auto-generates personalized message on profile open with ONE "Send Message" button
// - Logs sent messages & syncs incoming prospect replies live to Unified Inbox & Dashboard

window.addEventListener('unhandledrejection', (e) => {
  if (
    e.reason?.message?.includes('Extension context invalidated') ||
    e.reason?.message?.includes('Cannot read properties of undefined')
  ) {
    e.preventDefault()
  }
})

;(function () {
  if (document.getElementById('lia-panel')) return

  const GARBAGE_NAME_RE =
    /^(linkedin|feed|home|messaging|notifications|my network|jobs|search|profile|member|linkedin member|activity|post|posts)$/i
  const EDUCATION_RE =
    /\b(university|college|school of|institute of|iit\b|iim\b|nit\b|bits\b|academy|vidyalaya|high school|polytechnic)\b/i

  function isContextValid() {
    try {
      return typeof chrome !== 'undefined' && !!chrome.runtime?.id
    } catch {
      return false
    }
  }

  async function safeStorageGet(keys) {
    if (!isContextValid()) return {}
    try {
      return await chrome.storage.local.get(keys)
    } catch {
      return {}
    }
  }

  async function safeStorageSet(obj) {
    if (!isContextValid()) return
    try {
      await chrome.storage.local.set(obj)
    } catch {}
  }

  async function safeRuntimeSendMessage(msg) {
    if (!isContextValid()) return null
    try {
      return await chrome.runtime.sendMessage(msg)
    } catch {
      return null
    }
  }

  async function apiCall(path, body, method = 'POST') {
    return safeRuntimeSendMessage({
      type: 'EXTENSION_API_CALL',
      path,
      method,
      body,
    })
  }

  function cleanPersonName(raw) {
    if (!raw) return ''
    const cleaned = String(raw)
      .replace(/^\(\d+\)\s*/, '') // strip "(86) " unread count from document.title
      .replace(/\s*\|.*$/, '') // strip " | LinkedIn"
      .replace(/\b(he\/him|she\/her|they\/them)\b/gi, '')
      .replace(/\s*·\s*(1st|2nd|3rd\+?|following)\b.*$/i, '')
      .replace(/\s*\([^)]*\)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (cleaned.length < 2 || cleaned.length > 75) return ''
    if (GARBAGE_NAME_RE.test(cleaned)) return ''
    return cleaned
  }

  function cleanCompanyName(raw) {
    if (!raw) return ''
    const cleaned = String(raw)
      .replace(/^current\s+company:\s*/i, '')
      .replace(/\.\s*click\s+to\s+skip.*$/i, '')
      .replace(/\s*·\s*(full-time|part-time|self-employed|freelance|contract|internship|trainee).*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (cleaned.length < 2 || cleaned.length > 90) return ''
    if (GARBAGE_NAME_RE.test(cleaned)) return ''
    if (/^\d+\s*(yr|yrs|mo|mos|year|month|follower|connection)/i.test(cleaned)) return ''
    return cleaned
  }

  // ─── Scrape current LinkedIn Profile or Messaging Thread ────────────────────
  function getProfileData() {
    const url = window.location.href
    const mainEl = document.querySelector('main') || document.body

    // ── Case A: /messaging/thread/* ───────────────────────────────────────────
    if (url.includes('/messaging/thread/')) {
      const threadNameEl =
        document.querySelector('.msg-thread__top-actions-bar .msg-thread-heading__name') ||
        document.querySelector('.msg-thread__link-to-profile') ||
        document.querySelector('.msg-s-event-listitem--other .msg-s-message-group__name') ||
        document.querySelector('[class*="thread-header"] h2') ||
        document.querySelector('main h2.msg-entity-lockup__entity-title')

      const profileLinkEl =
        document.querySelector('.msg-thread__top-actions-bar a[href*="/in/"]') ||
        document.querySelector('a.msg-thread__link-to-profile[href*="/in/"]') ||
        document.querySelector('main a[href*="linkedin.com/in/"]')

      const href = profileLinkEl ? profileLinkEl.getAttribute('href') || '' : ''
      const slugMatch = href.match(/\/in\/([^/?#]+)/i)
      const threadSlug = slugMatch ? decodeURIComponent(slugMatch[1]).toLowerCase() : ''

      const headlineEl =
        document.querySelector('.msg-entity-lockup__entity-info') ||
        document.querySelector('.msg-thread__top-actions-bar .t-12') ||
        document.querySelector('.msg-thread-lead__headline')

      const name = cleanPersonName(threadNameEl ? threadNameEl.innerText : '')
      const firstName = name.split(/\s+/)[0] || ''
      const lastName = name.split(/\s+/).slice(1).join(' ')
      const headline = headlineEl ? headlineEl.innerText.trim().split('\n')[0].trim() : ''
      const atMatch = headline.match(/\b(?:at|@)\s+([^|•·,\n]{2,65})/i)
      const company = atMatch ? cleanCompanyName(atMatch[1]) : ''

      return {
        profileId: threadSlug || (name ? name.toLowerCase().replace(/\s+/g, '-') : ''),
        linkedinUrl: threadSlug ? `https://www.linkedin.com/in/${threadSlug}` : '',
        name,
        firstName,
        lastName,
        headline,
        company,
        about: '',
        recentPost: '',
        isProfile: Boolean(name || threadSlug),
        isMessagingThread: true,
      }
    }

    // ── Case B: /in/<slug> Profile Page ───────────────────────────────────────
    const isProfilePage = url.includes('/in/')
    const profileId = isProfilePage
      ? decodeURIComponent(url.split('/in/')[1].split('/')[0].split('?')[0].split('#')[0]).toLowerCase()
      : ''

    if (!isProfilePage) {
      return {
        profileId: '',
        linkedinUrl: '',
        name: '',
        firstName: '',
        lastName: '',
        headline: '',
        company: '',
        about: '',
        recentPost: '',
        isProfile: false,
      }
    }

    // 1. Name — strictly inside <main> (NEVER <header> which holds LinkedIn's logo <h1>!)
    let name = ''
    const headingCandidates = [
      ...mainEl.querySelectorAll(
        'h1.text-heading-xlarge, .pv-text-details__left-panel h1, section:first-of-type h1, [data-view-name*="profile"] h1, h1, section:first-of-type h2',
      ),
    ]
    for (const el of headingCandidates) {
      if (el.closest('header, nav, aside, #lia-panel')) continue
      if (el.offsetParent === null) continue
      const candidate = cleanPersonName((el.innerText || el.textContent || '').split('\n')[0])
      if (candidate) {
        name = candidate
        break
      }
    }

    // Reliable document.title fallback: "(86) Dhaval Kulkarni | LinkedIn" -> "Dhaval Kulkarni"
    if (!name && document.title) {
      const strippedTitle = document.title.replace(/^\(\d+\)\s*/, '').trim()
      const parts = strippedTitle.split('|').map((p) => p.trim())
      for (const part of parts) {
        const cleaned = cleanPersonName(part)
        if (cleaned) {
          name = cleaned
          break
        }
      }
    }

    const firstName = name.split(/\s+/)[0] || ''
    const lastName = name.split(/\s+/).slice(1).join(' ')

    // 2. Headline (What they do) — inside <main>'s top profile section
    let headline = ''
    const topSection = mainEl.querySelector('section') || mainEl
    for (const sel of [
      '.text-body-medium.break-words',
      '.pv-text-details__left-panel .text-body-medium',
      '[data-generated-suggestion-target]',
    ]) {
      const el = topSection.querySelector(sel) || mainEl.querySelector(sel)
      const txt = el ? (el.innerText || el.textContent || '').trim().split('\n')[0].trim() : ''
      if (txt.length >= 10 && txt.length <= 360 && !GARBAGE_NAME_RE.test(txt)) {
        headline = txt
        break
      }
    }

    if (!headline) {
      const nameNode = headingCandidates.find((el) => cleanPersonName(el.innerText) === name)
      const spans = [...topSection.querySelectorAll('div.text-body-medium, span[aria-hidden="true"]')]
      for (const s of spans) {
        if (nameNode && !(nameNode.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          continue
        }
        const t = (s.innerText || s.textContent || '').trim().split('\n')[0].trim()
        if (
          t.length >= 16 &&
          t.length <= 360 &&
          t !== name &&
          !/follower|connection|contact info|mutual/i.test(t) &&
          !/^(he\/him|she\/her|they\/them|1st|2nd|3rd)/i.test(t) &&
          !/^\d/.test(t)
        ) {
          headline = t
          break
        }
      }
    }

    // 3. Company — multi-strategy extractor for LinkedIn's 2026 top-card & Experience layout
    let company = ''

    // Strategy 3a: Top-card `aria-label="Current company: Receivables Exchange of India Ltd (RXIL)..."`
    const currentCompanyAriaEl =
      mainEl.querySelector('button[aria-label*="Current company" i]') ||
      mainEl.querySelector('[aria-label*="Current company" i]')
    if (currentCompanyAriaEl) {
      const aria = currentCompanyAriaEl.getAttribute('aria-label') || ''
      const fromAria = cleanCompanyName(aria)
      const fromText = cleanCompanyName((currentCompanyAriaEl.innerText || '').split('\n')[0])
      company = fromText || fromAria
    }

    // Strategy 3b: Right-hand organization list inside top profile card (skips Universities/Schools!)
    if (!company && topSection) {
      const orgButtons = [
        ...topSection.querySelectorAll(
          'ul li button, ul li a[href*="#experience"], .pv-text-details__right-panel button, .pv-text-details__right-panel-item-text',
        ),
      ]
      const nonEduCandidates = []
      const allCandidates = []
      for (const btn of orgButtons) {
        if (btn.closest('#lia-panel')) continue
        const rawTxt = (btn.innerText || btn.textContent || '').trim().split('\n')[0]
        const c = cleanCompanyName(rawTxt)
        if (!c || /^(message|follow|connect|more|pending|contact info)$/i.test(c)) continue
        allCandidates.push(c)
        if (!EDUCATION_RE.test(c)) nonEduCandidates.push(c)
      }
      company = nonEduCandidates[0] || allCandidates[0] || ''
    }

    // Strategy 3c: Experience section (`#experience` or `<h2>Experience</h2>`)
    if (!company) {
      let expSection = null
      const expAnchor = document.getElementById('experience')
      if (expAnchor) {
        expSection = expAnchor.closest('section')
      }
      if (!expSection) {
        for (const sec of mainEl.querySelectorAll('section')) {
          const h2 = sec.querySelector('h2')
          if (h2 && /\bexperience\b/i.test(h2.innerText || h2.textContent || '')) {
            expSection = sec
            break
          }
        }
      }
      if (expSection) {
        const firstEntity = expSection.querySelector('li.artdeco-list__item, .pvs-entity')
        if (firstEntity) {
          // Grouped multi-role at same company puts company in first bold span above "X yrs Y mos";
          // Single-role puts Role in bold and "Company · Full-time" in `.t-14.t-normal`.
          const normalLine = firstEntity.querySelector(
            '.t-14.t-normal:not(.t-black--light) span[aria-hidden="true"]',
          )
          const boldLine = firstEntity.querySelector(
            '.mr1.t-bold span[aria-hidden="true"], .t-bold span[aria-hidden="true"]',
          )
          const normalTxt = normalLine ? (normalLine.innerText || '').trim() : ''
          const boldTxt = boldLine ? (boldLine.innerText || '').trim() : ''

          if (/^\d+\s*(yr|yrs|mo|mos)/i.test(normalTxt) && boldTxt) {
            company = cleanCompanyName(boldTxt)
          } else if (normalTxt) {
            company = cleanCompanyName(normalTxt)
          }
        }
      }
    }

    // Strategy 3d: Parse " at <Company>" / " @ <Company>" from headline
    if (!company && headline) {
      const atMatch = headline.match(/\b(?:at|@)\s+([^|•·,\n]{2,65})/i)
      if (atMatch?.[1]) {
        company = cleanCompanyName(atMatch[1])
      }
    }

    // Strategy 3e: First /company/ link inside <main> top card
    if (!company) {
      for (const link of topSection.querySelectorAll('a[href*="/company/"]')) {
        const span = link.querySelector('span[aria-hidden="true"]')
        const t = cleanCompanyName(
          span ? span.innerText || span.textContent : link.innerText || link.textContent,
        )
        if (t && !/follow|see all/i.test(t) && !EDUCATION_RE.test(t)) {
          company = t
          break
        }
      }
    }

    // 4. About summary & recent post for deep AI personalization
    let about = ''
    for (const sec of mainEl.querySelectorAll('section')) {
      const h2 = sec.querySelector('h2')
      if (!h2 || !/\babout\b/i.test(h2.innerText || h2.textContent || '')) continue
      for (const s of sec.querySelectorAll('span[aria-hidden="true"]')) {
        const t = (s.innerText || s.textContent || '').trim()
        if (t.length > 35) {
          about = t.slice(0, 500)
          break
        }
      }
      if (about) break
    }

    const postSpans = [
      ...mainEl.querySelectorAll(
        '.feed-shared-update-v2__description span[dir="ltr"], .update-components-text span[dir="ltr"]',
      ),
    ]
    const recentPost = postSpans
      .map((el) => (el.innerText || '').trim())
      .find((t) => t.length > 30)
      ?.slice(0, 300) || ''

    return {
      profileId,
      linkedinUrl: `https://www.linkedin.com/in/${profileId}`,
      name,
      firstName,
      lastName,
      headline,
      company,
      about,
      recentPost,
      isProfile: Boolean(profileId),
    }
  }

  // ─── Inject Clean v2.0 Floating Panel ───────────────────────────────────────
  const panel = document.createElement('div')
  panel.id = 'lia-panel'
  panel.innerHTML = `
    <div id="lia-header">
      <div class="lia-header-left">
        <h3>OutreachAI</h3>
        <span class="lia-sync-pill"><span class="lia-sync-dot"></span>v2.0 Synced</span>
      </div>
      <button id="lia-toggle" title="Minimize">−</button>
    </div>
    <div id="lia-body">
      <div id="lia-profile-info">Detecting LinkedIn profile…</div>

      <div class="lia-compose-head">
        <span class="lia-label">✨ AI Personalized Message</span>
        <button type="button" id="lia-regen-btn" class="lia-regen-link" title="Generate another AI angle">↻ Regenerate</button>
      </div>

      <textarea id="lia-template-preview" class="lia-textarea" rows="5" placeholder="Opening a LinkedIn profile automatically writes a personalized message here…"></textarea>

      <button type="button" id="lia-send-one-btn" class="lia-btn-send-one">
        🚀 Send Message
      </button>

      <div id="lia-status-msg"></div>

      <div class="lia-footer-links">
        <a href="https://outreachai.in/inbox" target="_blank" rel="noopener noreferrer" id="lia-inbox-link">📥 Open Unified Inbox ↗</a>
        <a href="https://outreachai.in/dashboard" target="_blank" rel="noopener noreferrer" id="lia-dash-link">Dashboard ↗</a>
      </div>
    </div>
  `

  const fab = document.createElement('div')
  fab.id = 'lia-collapsed'
  fab.title = 'Open OutreachAI'
  fab.textContent = 'in'

  document.body.appendChild(panel)
  document.body.appendChild(fab)

  // Collapse / Expand
  document.getElementById('lia-toggle').addEventListener('click', () => {
    panel.style.display = 'none'
    fab.style.display = 'flex'
  })
  fab.addEventListener('click', () => {
    panel.style.display = ''
    fab.style.display = 'none'
    void hydrateProspectAndMessage(false)
  })

  // Draggable header
  let dragging = false
  let dragOffsetX = 0
  let dragOffsetY = 0
  document.getElementById('lia-header').addEventListener('mousedown', (e) => {
    if (e.target.closest('#lia-toggle')) return
    dragging = true
    dragOffsetX = e.clientX - panel.getBoundingClientRect().left
    dragOffsetY = e.clientY - panel.getBoundingClientRect().top
  })
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return
    panel.style.left = `${e.clientX - dragOffsetX}px`
    panel.style.top = `${e.clientY - dragOffsetY}px`
    panel.style.right = 'auto'
  })
  document.addEventListener('mouseup', () => {
    dragging = false
  })

  // Sync dynamic dashboard links if using custom/local origin
  safeStorageGet(['dashUrl']).then(({ dashUrl }) => {
    const base = (dashUrl || 'https://outreachai.in').replace(/\/$/, '')
    const inboxLink = document.getElementById('lia-inbox-link')
    const dashLink = document.getElementById('lia-dash-link')
    if (inboxLink) inboxLink.href = `${base}/inbox`
    if (dashLink) dashLink.href = `${base}/dashboard`
  })

  // Ensure background auto-auth runs silently right away (zero login prompt!)
  void safeRuntimeSendMessage({ type: 'AUTO_CONNECT_CHECK' })

  function showStatus(msg, variant = 'success', keepMs = 7000) {
    const el = document.getElementById('lia-status-msg')
    if (!el) return
    el.textContent = msg
    el.className =
      variant === 'error' ? 'lia-error' : variant === 'info' ? 'lia-info' : 'lia-success'
    el.style.display = 'block'
    if (keepMs > 0) {
      setTimeout(() => {
        if (el.textContent === msg) el.style.display = 'none'
      }, keepMs)
    }
  }

  function renderProfileCard(profile, conversationMeta) {
    const box = document.getElementById('lia-profile-info')
    if (!box) return
    box.textContent = ''

    if (!profile?.name && !profile?.profileId) {
      box.textContent = 'Open any LinkedIn profile (/in/…) to auto-write a personalized DM.'
      return
    }

    const nameEl = document.createElement('div')
    nameEl.className = 'lia-prof-name'
    nameEl.textContent = profile.name || profile.profileId
    box.appendChild(nameEl)

    if (profile.company) {
      const compEl = document.createElement('div')
      compEl.className = 'lia-prof-company'
      compEl.textContent = `🏢 ${profile.company}`
      compEl.title = profile.company
      box.appendChild(compEl)
    }

    if (profile.headline) {
      const roleEl = document.createElement('div')
      roleEl.className = 'lia-prof-role'
      roleEl.textContent = profile.headline
      roleEl.title = profile.headline
      box.appendChild(roleEl)
    }

    if (conversationMeta?.hasReply) {
      const repBadge = document.createElement('div')
      repBadge.style.cssText =
        'margin-top:6px;font-size:11px;font-weight:700;color:#059669'
      repBadge.textContent = '💬 Replied — synced in your OutreachAI Inbox!'
      box.appendChild(repBadge)
    } else if (conversationMeta?.alreadySent) {
      const sentBadge = document.createElement('div')
      sentBadge.style.cssText =
        'margin-top:6px;font-size:11px;font-weight:600;color:#2563eb'
      sentBadge.textContent = '✓ Previously messaged & tracked in Inbox'
      box.appendChild(sentBadge)
    }
  }

  // ─── State for Current Active Prospect (Merged DOM + OutreachAI DB) ─────────
  let currentProspect = null
  let lastHydratedSlug = ''
  let hydratingSlug = ''

  function buildInstantLocalDraft(p) {
    const first = p.firstName || 'there'
    const shortRole = p.headline ? p.headline.split(/[|•·]/)[0].trim().slice(0, 60) : ''
    if (p.company && shortRole) {
      return `Hi ${first},\n\nSaw your work as ${shortRole} at ${p.company} and wanted to connect. Open to a quick 15-min chat this week to exchange ideas?`
    }
    if (p.company) {
      return `Hi ${first},\n\nNoticed what you're driving at ${p.company} and thought there could be great overlap. Open to a quick chat this week?`
    }
    if (shortRole) {
      return `Hi ${first},\n\nSaw your work in ${shortRole} and wanted to reach out directly. Open to connecting this week?`
    }
    return `Hi ${first},\n\nCame across your profile and would love to connect for a quick conversation this week.`
  }

  async function hydrateProspectAndMessage(forceRegenerate = false, retries = 8) {
    const scraped = getProfileData()
    const box = document.getElementById('lia-profile-info')
    const ta = document.getElementById('lia-template-preview')
    const regenBtn = document.getElementById('lia-regen-btn')

    if (!scraped.isProfile) {
      currentProspect = null
      lastHydratedSlug = ''
      renderProfileCard(null)
      if (ta && !ta.value) {
        ta.value = ''
      }
      return
    }

    // Wait briefly if LinkedIn SPA hasn't rendered the person's name OR top-card company/role yet
    if (!scraped.name && retries > 0) {
      if (box) box.textContent = 'Reading LinkedIn profile…'
      setTimeout(() => void hydrateProspectAndMessage(forceRegenerate, retries - 1), 450)
      return
    }
    if (!scraped.isMessagingThread && !scraped.company && !scraped.headline && retries > 5) {
      renderProfileCard(scraped)
      setTimeout(() => void hydrateProspectAndMessage(forceRegenerate, retries - 1), 450)
      return
    }

    currentProspect = { ...scraped }
    renderProfileCard(currentProspect)

    // Avoid re-generating when already hydrated for this exact slug unless forced
    if (!forceRegenerate && scraped.profileId && lastHydratedSlug === scraped.profileId) {
      return
    }
    if (!forceRegenerate && hydratingSlug === scraped.profileId) {
      return
    }

    hydratingSlug = scraped.profileId
    if (regenBtn) {
      regenBtn.disabled = true
      regenBtn.textContent = '✨ Writing…'
    }
    if (ta && (forceRegenerate || !ta.value || lastHydratedSlug !== scraped.profileId)) {
      ta.value = buildInstantLocalDraft(scraped)
    }

    try {
      const res = await apiCall('/api/extension/prospect-context', {
        profileId: scraped.profileId,
        linkedinUrl: scraped.linkedinUrl,
        name: scraped.name,
        headline: scraped.headline,
        company: scraped.company,
        about: scraped.about,
        recentPost: scraped.recentPost,
        forceRegenerate,
      })

      if (res?.ok && res.data?.prospect) {
        const merged = {
          ...scraped,
          ...res.data.prospect,
          name: res.data.prospect.name || scraped.name,
          firstName: res.data.prospect.firstName || scraped.firstName,
          company: res.data.prospect.company || scraped.company,
          headline: res.data.prospect.headline || scraped.headline,
        }
        currentProspect = merged
        lastHydratedSlug = scraped.profileId
        renderProfileCard(merged, res.data.conversation)

        if (ta && res.data.message) {
          ta.value = res.data.message
        }
      } else {
        lastHydratedSlug = scraped.profileId
      }
    } catch {
      lastHydratedSlug = scraped.profileId
    } finally {
      hydratingSlug = ''
      if (regenBtn) {
        regenBtn.disabled = false
        regenBtn.textContent = '↻ Regenerate'
      }
      // If LinkedIn lazy-rendered Experience / Current company slightly after initial paint, pick it up once
      if (!forceRegenerate && !currentProspect?.company && scraped.profileId) {
        const expectedSlug = scraped.profileId
        setTimeout(() => {
          if (currentProspect?.profileId !== expectedSlug || currentProspect?.company) return
          const lateScrape = getProfileData()
          if (lateScrape.profileId === expectedSlug && lateScrape.company) {
            void hydrateProspectAndMessage(true, 0)
          }
        }, 1800)
      }
    }
  }

  document.getElementById('lia-regen-btn').addEventListener('click', () => {
    void hydrateProspectAndMessage(true, 0)
  })

  // ─── LinkedIn DOM Automated Send Helpers (DM + Connect-with-Note) ───────────
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  function trimForConnectionNote(message) {
    const clean = String(message || '').trim()
    if (clean.length <= 300) return clean
    const urlMatch = clean.match(/https?:\/\/[^\s]+\/meet\/[^\s]+/i)
    if (urlMatch) {
      const link = urlMatch[0]
      const withoutLink = clean.replace(link, '').replace(/\s+/g, ' ').trim()
      const budget = Math.max(40, 300 - link.length - 5)
      return `${withoutLink.slice(0, budget).trimEnd()}… ${link}`.slice(0, 300)
    }
    return `${clean.slice(0, 297).trimEnd()}...`
  }

  function getProfileTopCardClickables() {
    const scope = document.querySelector('main') || document.body
    const raw = [...scope.querySelectorAll('button, a, div[role="button"]')]
    return raw.filter((el) => {
      if (!el || el.closest('aside')) return false
      if (el.closest('#lia-panel, #lia-autopilot-hud, #lia-queue-runner-bar')) return false
      const rect = el.getBoundingClientRect()
      if (rect.width < 20 || rect.height < 16) return false
      return rect.top >= 40 && rect.top <= 780
    })
  }

  function getCleanLabel(el) {
    return ((el.innerText || el.textContent || '') + ' ' + (el.getAttribute('aria-label') || ''))
      .replace(/\s+/g, ' ')
      .trim()
  }

  function closeOpenModalsQuietly() {
    for (const sel of [
      'button[aria-label="Dismiss"]',
      '.artdeco-modal__dismiss',
      '.msg-overlay-bubble-header__control--close-btn',
      'button[data-control-name="overlay.close_conversation_window"]',
    ]) {
      const btn = document.querySelector(sel)
      if (btn && btn.offsetParent !== null) {
        try {
          btn.click()
        } catch {}
      }
    }
  }

  function injectTextIntoEditable(box, messageText) {
    box.click()
    box.focus()
    let filled = false
    try {
      const sel = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(box)
      sel.removeAllRanges()
      sel.addRange(range)
      document.execCommand('delete', false, null)
      filled = document.execCommand('insertText', false, messageText)
    } catch {}

    if (!filled || !(box.innerText || '').trim()) {
      box.innerHTML = ''
      const p = document.createElement('p')
      p.textContent = messageText
      box.appendChild(p)
    }

    box.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: messageText,
      }),
    )
    box.dispatchEvent(new Event('change', { bubbles: true }))
  }

  async function clickVisibleSendButton() {
    const sendStart = Date.now()
    while (Date.now() - sendStart < 3200) {
      await sleep(220)
      const sendBtns = [
        ...document.querySelectorAll('button.msg-form__send-button:not([disabled])'),
        ...document.querySelectorAll('.msg-form button[type="submit"]:not([disabled])'),
        ...[
          ...document.querySelectorAll('.msg-overlay-conversation-bubble button, .msg-form button'),
        ].filter(
          (b) => !b.disabled && /^send$/i.test((b.innerText || b.textContent || '').trim()),
        ),
      ].filter(
        (b) => b.getBoundingClientRect().width > 0 && b.getAttribute('aria-disabled') !== 'true',
      )

      const sendBtn = sendBtns[sendBtns.length - 1]
      if (sendBtn) {
        sendBtn.click()
        await sleep(1100)
        return true
      }
    }
    return false
  }

  async function trySendInOpenThread(messageText) {
    if (!location.pathname.startsWith('/messaging')) return { sent: false }
    const boxes = [
      ...document.querySelectorAll(
        '.msg-form__contenteditable[contenteditable="true"], div[role="textbox"][contenteditable="true"]',
      ),
    ].filter((el) => el.isContentEditable && el.getBoundingClientRect().width > 0)
    if (boxes.length === 0) return { sent: false }
    const box = boxes[boxes.length - 1]
    injectTextIntoEditable(box, messageText)
    const clicked = await clickVisibleSendButton()
    return clicked ? { sent: true, method: 'dm_thread' } : { sent: false, prefilled: true }
  }

  async function trySendDirectMessage(messageText) {
    const candidates = getProfileTopCardClickables()

    const msgBtn = candidates.find((el) => {
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
      const aria = (el.getAttribute('aria-label') || '').trim()
      const href = (el.getAttribute('href') || '').trim()
      const isMsg =
        /^message$/i.test(txt) ||
        /^message\s+/i.test(aria) ||
        href.includes('/messaging/compose/')
      if (!isMsg) return false
      const hasLock =
        !!el.querySelector('svg[data-test-icon*="lock"], [class*="lock"], li-icon[type*="lock"]') ||
        /inmail|locked|premium|upgrade/i.test(aria)
      return !hasLock
    })

    if (!msgBtn) return { sent: false, reason: 'no_unlocked_message_button' }

    msgBtn.click()

    let box = null
    const waitStart = Date.now()
    while (Date.now() - waitStart < 4000) {
      await sleep(250)
      const upsell = document.querySelector(
        '.msg-inmail-upsell, [data-test-modal-id*="upsell"], .premium-upsell-link',
      )
      const inmailSubject = document.querySelector('input.msg-form__subject, input[name="subject"]')
      const modalHeading = document.querySelector('.artdeco-modal h2, .artdeco-modal h1')
      if (
        upsell ||
        (inmailSubject && inmailSubject.offsetParent !== null) ||
        (modalHeading && /premium|inmail|sales navigator/i.test(modalHeading.textContent || ''))
      ) {
        closeOpenModalsQuietly()
        return { sent: false, reason: 'inmail_locked' }
      }

      for (const sel of [
        '.msg-form__contenteditable[contenteditable="true"]',
        '.msg-form__msg-content-container [contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
      ]) {
        const els = [...document.querySelectorAll(sel)].filter(
          (el) => el.isContentEditable && el.getBoundingClientRect().width > 0,
        )
        if (els.length > 0) {
          box = els[els.length - 1]
          break
        }
      }
      if (box) break
    }

    if (!box) return { sent: false, reason: 'compose_box_not_opened' }

    injectTextIntoEditable(box, messageText)
    const clicked = await clickVisibleSendButton()
    if (clicked) {
      return { sent: true, method: 'dm' }
    }
    return { sent: false, prefilled: true, reason: 'send_button_disabled' }
  }

  async function trySendConnectWithNote(messageText) {
    const candidates = getProfileTopCardClickables()

    const alreadyPending = candidates.find((el) => /\bpending\b/i.test(getCleanLabel(el)))
    if (alreadyPending) {
      return { sent: true, method: 'already_pending' }
    }

    let connectBtn = candidates.find((el) => {
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
      const aria = (el.getAttribute('aria-label') || '').trim()
      const href = (el.getAttribute('href') || '').trim()
      return (
        /^connect$/i.test(txt) ||
        /invite\s+.+\s+to\s+connect/i.test(aria) ||
        href.includes('/preload/custom-invite/')
      )
    })

    if (!connectBtn) {
      const moreBtn = candidates.find((el) => {
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
        const aria = (el.getAttribute('aria-label') || '').trim()
        return /^more$/i.test(txt) || /more actions/i.test(aria)
      })
      if (moreBtn) {
        moreBtn.click()
        await sleep(750)
        const dropdownItems = [
          ...document.querySelectorAll(
            '.artdeco-dropdown__content:not([aria-hidden="true"]) div[role="button"], .artdeco-dropdown__content:not([aria-hidden="true"]) button, .artdeco-dropdown__content:not([aria-hidden="true"]) a, .artdeco-dropdown__content:not([aria-hidden="true"]) li, [role="menu"] [role="menuitem"], [role="menu"] a, [role="menu"] div[role="button"]',
          ),
        ].filter((el) => el.getBoundingClientRect().width > 0)
        connectBtn = dropdownItems.find((el) => {
          const lbl = getCleanLabel(el)
          const href = (el.getAttribute('href') || '').trim()
          return (
            (/\bconnect\b/i.test(lbl) && !/\bdisconnect\b/i.test(lbl)) ||
            href.includes('/preload/custom-invite/')
          )
        })
      }
    }

    if (!connectBtn) {
      return { sent: false, reason: 'no_connect_or_unlocked_dm_on_profile' }
    }

    connectBtn.click()

    let modal = null
    const modalStart = Date.now()
    while (Date.now() - modalStart < 4000) {
      await sleep(250)
      modal = [
        ...document.querySelectorAll(
          '.artdeco-modal, [role="dialog"].send-invite, div[role="dialog"]',
        ),
      ].find((m) => m.getBoundingClientRect().width > 0)
      if (modal) break
    }

    if (!modal) {
      await sleep(1000)
      return { sent: true, method: 'connect_direct' }
    }

    const modalBtns = () => [...modal.querySelectorAll('button')]
    const addNoteBtn = modalBtns().find((b) => /add a note/i.test(getCleanLabel(b)) && !b.disabled)
    const noteText = trimForConnectionNote(messageText)

    if (addNoteBtn && noteText) {
      addNoteBtn.click()
      await sleep(600)

      const ta =
        modal.querySelector('textarea[name="message"]') ||
        modal.querySelector('#custom-message') ||
        modal.querySelector('textarea')

      if (ta && !ta.disabled) {
        ta.focus()
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          'value',
        )?.set
        if (nativeSetter) nativeSetter.call(ta, noteText)
        else ta.value = noteText

        ta.dispatchEvent(new Event('input', { bubbles: true }))
        ta.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(550)

        const sendNoteBtn = modalBtns().find((b) => {
          const lbl = getCleanLabel(b)
          return (
            !b.disabled &&
            b.getAttribute('aria-disabled') !== 'true' &&
            /\bsend\b/i.test(lbl) &&
            !/without/i.test(lbl)
          )
        })

        if (sendNoteBtn) {
          sendNoteBtn.click()
          await sleep(1200)
          return { sent: true, method: 'connect_with_note' }
        }
      }
    }

    const sendWithoutBtn = modalBtns().find((b) => {
      const lbl = getCleanLabel(b)
      return (
        !b.disabled &&
        (/send without a note/i.test(lbl) || /^send$/i.test((b.innerText || '').trim()))
      )
    })
    if (sendWithoutBtn) {
      sendWithoutBtn.click()
      await sleep(1000)
      return { sent: true, method: 'connect_without_note' }
    }

    closeOpenModalsQuietly()
    return { sent: false, reason: 'invite_modal_send_unavailable' }
  }

  // ─── ONE-BUTTON SEND + UNIFIED INBOX & DASHBOARD SYNC ──────────────────────
  document.getElementById('lia-send-one-btn').addEventListener('click', async () => {
    const ta = document.getElementById('lia-template-preview')
    const messageText = ta ? ta.value.trim() : ''
    const prospect = currentProspect || getProfileData()

    if (!prospect?.isProfile && !prospect?.profileId && !prospect?.name) {
      showStatus('Open a LinkedIn profile or conversation thread first.', 'error')
      return
    }
    if (!messageText) {
      showStatus('Write or generate a message above before sending.', 'error')
      return
    }

    const btn = document.getElementById('lia-send-one-btn')
    btn.disabled = true
    btn.textContent = '⏳ Sending on LinkedIn…'
    showStatus('Sending message on LinkedIn & syncing to your Inbox…', 'info', 0)

    try {
      let outcome = await trySendInOpenThread(messageText)
      if (!outcome.sent && !outcome.prefilled) {
        outcome = await trySendDirectMessage(messageText)
      }
      if (!outcome.sent && !outcome.prefilled) {
        outcome = await trySendConnectWithNote(messageText)
      }

      if (outcome.sent || outcome.prefilled) {
        // Save locally for follow-up alarm
        try {
          const { contacts = {} } = await safeStorageGet('contacts')
          const pid = prospect.profileId || prospect.name.toLowerCase().replace(/\s+/g, '-')
          contacts[pid] = {
            profileId: pid,
            name: prospect.name,
            company: prospect.company || '',
            headline: prospect.headline || '',
            sentAt: Date.now(),
            status: 'sent',
          }
          await safeStorageSet({ contacts })
        } catch {}

        // Sync immediately to OutreachAI Unified Inbox (`/inbox`) & Dashboard (`/dashboard`)
        await apiCall('/api/extension/log-sent', {
          profileId: prospect.profileId,
          name: prospect.name,
          company: prospect.company,
          headline: prospect.headline,
          linkedinUrl: prospect.linkedinUrl,
          message: messageText,
          deliveryMethod: outcome.method || 'dm',
        })

        renderProfileCard(prospect, { alreadySent: true, hasReply: false })

        if (outcome.sent) {
          showStatus(
            '✅ Message sent & saved to OutreachAI Inbox! Any reply will automatically notify your Inbox & Dashboard.',
            'success',
            9000,
          )
        } else {
          showStatus(
            '✅ Message filled into LinkedIn box & logged to Inbox — click LinkedIn’s Send button to finish!',
            'success',
            9000,
          )
        }
      } else {
        await navigator.clipboard?.writeText?.(messageText).catch(() => {})
        showStatus(
          '📋 Direct DM is locked by LinkedIn on this profile — message copied to clipboard!',
          'error',
          7000,
        )
      }
    } finally {
      btn.disabled = false
      btn.textContent = '🚀 Send Message'
    }
  })

  // ─── Real-Time Inbound Reply Sync (List + Active Thread + Chat Overlay Bubbles) ─
  const syncedThreadSignatures = new Map()
  let lastReplyScanAt = 0

  async function syncAllLinkedInReplies() {
    if (!isContextValid()) return
    if (Date.now() - lastReplyScanAt < 8_000) return
    lastReplyScanAt = Date.now()

    const collected = []

    // Surface 1: /messaging/ conversation sidebar list
    const listItems = document.querySelectorAll(
      '.msg-conversation-listitem, .msg-conversations-container__convo-item',
    )
    for (const item of listItems) {
      const nameEl = item.querySelector(
        '.msg-conversation-listitem__participant-names, .conversation-list-item__title',
      )
      const name = cleanPersonName(nameEl ? nameEl.innerText : '')
      if (!name) continue

      const linkEl = item.querySelector('a[href*="/in/"]')
      const profileUrl = linkEl ? linkEl.getAttribute('href') : null
      const slugMatch = profileUrl?.match(/\/in\/([^/?#]+)/i)
      const profileId = slugMatch
        ? decodeURIComponent(slugMatch[1]).toLowerCase()
        : name.toLowerCase().replace(/\s+/g, '-')

      const snippetEl = item.querySelector(
        '.msg-conversation-listitem__message-snippet, .conversation-list-item__message',
      )
      const rawSnippet = snippetEl ? snippetEl.innerText.trim() : ''
      if (!rawSnippet) continue

      const unread =
        item.querySelector('.msg-conversation-listitem__unread-count, [class*="unread"]') !== null
      const startsWithYou = /^(you:|आप:)/i.test(rawSnippet)
      const lastSenderIsMe = startsWithYou ? true : !unread

      collected.push({
        profileId,
        participantName: name,
        participantUrl: profileUrl
          ? profileUrl.startsWith('http')
            ? profileUrl
            : `https://www.linkedin.com${profileUrl}`
          : `https://www.linkedin.com/in/${profileId}`,
        lastMessage: rawSnippet.replace(/^you:\s*/i, '').trim(),
        lastSenderIsMe,
        unread: !lastSenderIsMe,
      })
    }

    // Surface 2: Active /messaging/thread/* message bubbles
    if (location.pathname.includes('/messaging/thread/')) {
      const threadProfile = getProfileData()
      const events = [
        ...document.querySelectorAll('main .msg-s-message-list__event, main .msg-s-event-listitem'),
      ]
      if (events.length > 0 && (threadProfile.profileId || threadProfile.name)) {
        const lastEv = events[events.length - 1]
        const bodyEl =
          lastEv.querySelector('.msg-s-event-listitem__body') ||
          lastEv.querySelector('.msg-s-event__content')
        const bodyTxt = bodyEl ? (bodyEl.innerText || '').trim() : ''
        if (bodyTxt) {
          const isOutgoing =
            lastEv.querySelector('[class*="msg-s-message-group--outgoing"]') !== null ||
            lastEv.classList.contains('msg-s-event-listitem--me')
          collected.push({
            profileId:
              threadProfile.profileId || threadProfile.name.toLowerCase().replace(/\s+/g, '-'),
            participantName: threadProfile.name || threadProfile.profileId,
            participantUrl: threadProfile.linkedinUrl || null,
            lastMessage: bodyTxt,
            lastSenderIsMe: isOutgoing,
            unread: !isOutgoing,
          })
        }
      }
    }

    // Surface 3: Bottom-right LinkedIn Messaging Overlay Popups (works on ANY LinkedIn page!)
    const overlayBubbles = document.querySelectorAll('.msg-overlay-conversation-bubble')
    for (const bubble of overlayBubbles) {
      const headerNameEl =
        bubble.querySelector('.msg-overlay-bubble-header__title a') ||
        bubble.querySelector('.msg-overlay-bubble-header__title') ||
        bubble.querySelector('h2')
      const name = cleanPersonName(headerNameEl ? headerNameEl.innerText : '')
      if (!name) continue

      const linkEl = bubble.querySelector('a[href*="/in/"]')
      const href = linkEl ? linkEl.getAttribute('href') || '' : ''
      const m = href.match(/\/in\/([^/?#]+)/i)
      const profileId = m
        ? decodeURIComponent(m[1]).toLowerCase()
        : name.toLowerCase().replace(/\s+/g, '-')

      const msgs = [...bubble.querySelectorAll('.msg-s-event-listitem')]
      if (msgs.length === 0) continue
      const lastMsg = msgs[msgs.length - 1]
      const bodyEl = lastMsg.querySelector('.msg-s-event-listitem__body')
      const bodyTxt = bodyEl ? (bodyEl.innerText || '').trim() : ''
      if (!bodyTxt) continue

      const senderNameEl = lastMsg
        .closest('.msg-s-message-group')
        ?.querySelector('.msg-s-message-group__name')
      const senderName = cleanPersonName(senderNameEl ? senderNameEl.innerText : '')
      const isFromProspect =
        senderName && name
          ? senderName.toLowerCase().split(' ')[0] === name.toLowerCase().split(' ')[0]
          : lastMsg.querySelector('[class*="outgoing"]') === null &&
            !lastMsg.classList.contains('msg-s-event-listitem--me')

      collected.push({
        profileId,
        participantName: name,
        participantUrl: href
          ? href.startsWith('http')
            ? href
            : `https://www.linkedin.com${href}`
          : `https://www.linkedin.com/in/${profileId}`,
        lastMessage: bodyTxt,
        lastSenderIsMe: !isFromProspect,
        unread: Boolean(isFromProspect),
      })
    }

    // Also scan collapsed mini-inbox items inside `.msg-overlay-list-bubble`
    const miniItems = document.querySelectorAll(
      '.msg-overlay-list-bubble .msg-conversation-listitem',
    )
    for (const item of miniItems) {
      const nameEl = item.querySelector('.msg-conversation-listitem__participant-names')
      const snippetEl = item.querySelector('.msg-conversation-listitem__message-snippet')
      const name = cleanPersonName(nameEl ? nameEl.innerText : '')
      const rawSnippet = snippetEl ? snippetEl.innerText.trim() : ''
      if (!name || !rawSnippet) continue
      const unread =
        item.querySelector('.msg-conversation-listitem__unread-count, [class*="unread"]') !== null
      if (!unread) continue
      const profileId = name.toLowerCase().replace(/\s+/g, '-')
      collected.push({
        profileId,
        participantName: name,
        participantUrl: null,
        lastMessage: rawSnippet.replace(/^you:\s*/i, '').trim(),
        lastSenderIsMe: false,
        unread: true,
      })
    }

    // Deduplicate so we only POST threads whose latest message hasn't been synced yet
    const freshThreads = []
    for (const t of collected) {
      if (!t.profileId || !t.lastMessage) continue
      const sig = `${t.profileId}::${t.lastSenderIsMe ? 'out' : 'in'}::${t.lastMessage}`
      if (syncedThreadSignatures.get(t.profileId) === sig) continue
      syncedThreadSignatures.set(t.profileId, sig)
      freshThreads.push(t)
    }

    if (freshThreads.length === 0) return

    const res = await apiCall('/api/inbox/sync', { threads: freshThreads })
    if (res?.ok && Number(res.data?.newRepliesCount) > 0) {
      const rep = res.data.newReplies?.[0]
      if (rep) {
        showStatus(
          `💬 New reply from ${rep.participantName || rep.profileId} synced to your OutreachAI Inbox & Dashboard!`,
          'success',
          8000,
        )
      }
    }
  }

  // ─── Hands-Free 1-Click Bulk LinkedIn Autopilot Executor ────────────────────
  let activeAutopilotAid = null

  function renderAutopilotHud(text, showStop = true, tone = '#0A66C2') {
    let hud = document.getElementById('lia-autopilot-hud')
    if (!hud) {
      hud = document.createElement('div')
      hud.id = 'lia-autopilot-hud'
      document.body.appendChild(hud)
    }
    hud.style.cssText = `position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:2147483647;background:${tone};color:#fff;padding:10px 16px;border-radius:999px;box-shadow:0 12px 28px rgba(0,0,0,0.28);display:flex;align-items:center;gap:12px;font-family:system-ui,-apple-system,sans-serif;font-size:12.5px;font-weight:600;max-width:92vw;`
    hud.innerHTML = `
      <span>${text}</span>
      ${showStop ? '<button id="lia-autopilot-stop-btn" style="background:rgba(255,255,255,0.2);color:#fff;border:1px solid rgba(255,255,255,0.45);border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap">Stop</button>' : ''}
    `
    const stopBtn = document.getElementById('lia-autopilot-stop-btn')
    if (stopBtn) {
      stopBtn.onclick = async () => {
        await safeRuntimeSendMessage({ type: 'STOP_LINKEDIN_AUTOPILOT' })
        hud.remove()
      }
    }
  }

  async function consumeAutopilotHashBootstrap() {
    const hash = location.hash || ''
    const match = hash.match(/oa_boot=([^&]+)/)
    if (!match?.[1]) return
    try {
      const parsed = JSON.parse(atob(decodeURIComponent(match[1])))
      if (parsed?.t && parsed?.u) {
        await safeStorageSet({
          dashToken: parsed.t,
          dashUrl: parsed.u,
          dashIsSandbox: false,
          dashSyncedAt: Date.now(),
          ...(parsed.e ? { dashEmail: parsed.e } : {}),
        })
      }
      const cleanedHash = hash
        .replace(/([#&])oa_boot=[^&]+&?/, '$1')
        .replace(/^#&/, '#')
        .replace(/^#$/, '')
      history.replaceState({}, '', `${location.pathname}${location.search}${cleanedHash}`)
    } catch {}
  }

  async function waitForProfileReady(timeoutMs = 11000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (/\/(login|authwall|checkpoint|uas\/login)/i.test(location.pathname)) {
        return { ready: false, loggedOut: true }
      }
      const bodyText = document.body?.innerText || ''
      if (bodyText.includes("This page doesn't exist") || location.pathname.includes('/404/')) {
        return { ready: false, notFound: true }
      }
      const clickables = getProfileTopCardClickables()
      const hasActionBtn = clickables.some((el) =>
        /\b(message|connect|follow|more|pending)\b/i.test(getCleanLabel(el)),
      )
      if (hasActionBtn) {
        await sleep(1000)
        return { ready: true }
      }
      await sleep(350)
    }
    return { ready: true }
  }

  async function runHandsFreeAutopilot() {
    if (!isContextValid()) return
    if (!location.search.includes('outreachai_auto=1')) return

    await consumeAutopilotHashBootstrap()

    const params = new URLSearchParams(location.search)
    const aidParam = params.get('aid')
    if (aidParam && activeAutopilotAid === aidParam) return
    activeAutopilotAid = aidParam || location.href

    let { autopilotState } = await safeStorageGet(['autopilotState'])
    if (!autopilotState || !autopilotState.active) {
      const bootRes = await safeRuntimeSendMessage({
        type: 'BOOTSTRAP_AUTOPILOT_FROM_TAB',
        currentActionId: aidParam,
      })
      if (bootRes?.state?.active) {
        autopilotState = bootRes.state
      }
    }

    if (!autopilotState || !autopilotState.active) return

    const queue = Array.isArray(autopilotState.queue) ? autopilotState.queue : []
    const matchedIdx = aidParam ? queue.findIndex((a) => a.id === aidParam) : -1
    const idx = matchedIdx >= 0 ? matchedIdx : autopilotState.currentIndex || 0
    const currentAction = queue[idx]
    if (!currentAction) return

    renderAutopilotHud(
      `⚡ OutreachAI Autopilot (${idx + 1}/${queue.length}): Sending DM to ${currentAction.name || currentAction.profileId}…`,
    )

    const readyCheck = await waitForProfileReady()
    if (readyCheck.loggedOut) {
      renderAutopilotHud(
        '⚠️ Please sign in to LinkedIn first, then click 1-Click Auto-Send again.',
        false,
        '#dc2626',
      )
      await safeRuntimeSendMessage({
        type: 'AUTOPILOT_STEP_DONE',
        actionId: currentAction.id,
        ok: false,
        error: 'Not signed in to LinkedIn in browser',
        stopAll: true,
      })
      return
    }

    if (readyCheck.notFound) {
      renderAutopilotHud('⚠️ Profile unavailable — skipping to next lead…', true, '#d97706')
      await safeRuntimeSendMessage({
        type: 'AUTOPILOT_STEP_DONE',
        actionId: currentAction.id,
        ok: false,
        error: 'LinkedIn profile 404 / unavailable',
      })
      return
    }

    let outcome = { sent: false, reason: 'not_attempted' }
    if (currentAction.actionType !== 'connection_request') {
      outcome = await trySendDirectMessage(currentAction.message)
    }
    if (!outcome.sent) {
      outcome = await trySendConnectWithNote(currentAction.message)
    }

    if (outcome.sent) {
      renderAutopilotHud(
        `✅ Sent (${idx + 1}/${queue.length}) & synced to Inbox! Next lead in ~7s…`,
        true,
        '#059669',
      )
      await safeRuntimeSendMessage({
        type: 'AUTOPILOT_STEP_DONE',
        actionId: currentAction.id,
        ok: true,
      })
    } else {
      renderAutopilotHud(
        `⚠️ Could not message ${currentAction.name || currentAction.profileId} (${outcome.reason}) — moving to next…`,
        true,
        '#d97706',
      )
      await safeRuntimeSendMessage({
        type: 'AUTOPILOT_STEP_DONE',
        actionId: currentAction.id,
        ok: false,
        error: outcome.reason || 'Could not auto-send on profile',
      })
    }
  }

  // ─── Init + SPA Navigation & Periodic Reply Watcher ─────────────────────────
  void hydrateProspectAndMessage(false)

  if (location.search.includes('outreachai_auto=1')) {
    setTimeout(runHandsFreeAutopilot, 900)
  }

  // Sync replies initially and every 12 seconds on any open LinkedIn tab
  setTimeout(syncAllLinkedInReplies, 2800)
  setInterval(syncAllLinkedInReplies, 12_000)

  let lastUrl = location.href
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href
      setTimeout(() => void hydrateProspectAndMessage(false), 900)
      if (location.search.includes('outreachai_auto=1')) {
        setTimeout(runHandsFreeAutopilot, 900)
      }
      setTimeout(syncAllLinkedInReplies, 2200)
    }
  }).observe(document, { subtree: true, childList: true })

  // Expose prospect details to popup.js (for 1-Click WhatsApp Quick-Send)
  chrome.runtime?.onMessage?.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'GET_LINKEDIN_PROSPECT_INFO') {
      try {
        const p = currentProspect || getProfileData()
        const fullName = (p?.name || '').trim()
        const firstName = (p?.firstName || fullName.split(/\s+/)[0] || '').trim()
        const company = (p?.company || '').trim()
        const headline = (p?.headline || '').trim()
        const telLink = document.querySelector('a[href^="tel:"]')
        let phone = telLink
          ? telLink.getAttribute('href').replace(/^tel:/i, '').replace(/[^\d+]/g, '')
          : ''
        if (!phone) {
          const modalText = document.querySelector('.pv-contact-info')?.textContent || ''
          const m = modalText.match(/\+?\d[\d\s()-]{7,16}\d/)
          if (m) phone = m[0].replace(/[^\d+]/g, '')
        }
        sendResponse({ fullName, firstName, company, headline, phone })
      } catch {
        sendResponse({ fullName: '', firstName: '', company: '', headline: '', phone: '' })
      }
      return true
    }
  })
})()
