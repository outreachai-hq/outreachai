'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type LiveWaStage =
  | 'idle'
  | 'initializing'
  | 'qr_ready'
  | 'waiting_for_code'
  | 'completing_handshake'
  | 'connected'
  | 'error'

export interface ConnectedWaInfo {
  phoneId: string
  orgPhone: string | null
  displayName: string | null
}

function formatPairingCode(raw: string): string {
  const clean = raw.trim().toUpperCase()
  if (clean.length === 8 && !clean.includes('-')) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`
  }
  return clean
}

export function useLiveWaPairing(opts?: {
  onConnected?: (info: ConnectedWaInfo) => void
  onQr?: (phoneId: string, dataUrl: string) => void
  onPairingCode?: (code: string) => void
}) {
  const onConnectedRef = useRef(opts?.onConnected)
  const onQrRef = useRef(opts?.onQr)
  const onPairingCodeRef = useRef(opts?.onPairingCode)

  useEffect(() => {
    onConnectedRef.current = opts?.onConnected
    onQrRef.current = opts?.onQr
    onPairingCodeRef.current = opts?.onPairingCode
  }, [opts?.onConnected, opts?.onQr, opts?.onPairingCode])

  const esRef = useRef<EventSource | null>(null)
  const renewTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openInternalRef = useRef<
    ((phoneId: string, pairDigits?: string, isRenew?: boolean) => void) | null
  >(null)

  const [activePhoneId, setActivePhoneId] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [stage, setStage] = useState<LiveWaStage>('idle')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [expiresIn, setExpiresIn] = useState<number>(25)
  const [connectedPhone, setConnectedPhone] = useState<string | null>(null)

  const stopStream = useCallback(() => {
    if (renewTimeoutRef.current) {
      clearTimeout(renewTimeoutRef.current)
      renewTimeoutRef.current = null
    }
    if (esRef.current) {
      esRef.current.close()
      esRef.current = null
    }
  }, [])

  const openInternal = useCallback(
    (phoneId: string, pairDigits?: string, isRenew = false) => {
      stopStream()
      setActivePhoneId(phoneId)
      if (!isRenew) {
        setConnectedPhone(null)
        if (pairDigits) {
          setQrDataUrl(null)
          setPairingCode(null)
          setStage('initializing')
          setStatusMessage('Connecting to WhatsApp & generating 8-character pairing code…')
        } else {
          setPairingCode(null)
          setStage((prev) => (prev === 'qr_ready' ? 'qr_ready' : 'initializing'))
          setStatusMessage('Starting live encrypted WhatsApp QR session…')
        }
      }

      const params = new URLSearchParams({ phone: phoneId })
      if (pairDigits && !isRenew) {
        params.set('pairNumber', pairDigits)
      }

      const es = new EventSource(`/api/settings/whatsapp/phone/qr-stream?${params.toString()}`)
      esRef.current = es

      es.addEventListener('qr', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data) as {
            phoneId?: string
            dataUrl?: string
            expiresIn?: number
          }
          const resolvedId = data.phoneId || phoneId
          setActivePhoneId(resolvedId)
          if (data.dataUrl) {
            setQrDataUrl(data.dataUrl)
            setExpiresIn(data.expiresIn ?? 25)
            setStage('qr_ready')
            setStatusMessage(
              'Live Socket Active — Open WhatsApp → Linked Devices → Link a Device',
            )
            onQrRef.current?.(resolvedId, data.dataUrl)
          }
        } catch {}
      })

      es.addEventListener('pairing_code', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data) as { phoneId?: string; code?: string }
          if (data.phoneId) setActivePhoneId(data.phoneId)
          if (data.code) {
            const formatted = formatPairingCode(data.code)
            setPairingCode(formatted)
            setStage('waiting_for_code')
            setStatusMessage(
              'Enter this code in WhatsApp → Linked Devices → Link with phone number instead. Keep this screen open!',
            )
            onPairingCodeRef.current?.(formatted)
          }
        } catch {}
      })

      es.addEventListener('status', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data) as { stage?: string; message?: string }
          if (data.stage === 'completing_handshake') {
            setStage('completing_handshake')
            setQrDataUrl(null)
          }
          if (data.message) {
            setStatusMessage(data.message)
          }
        } catch {}
      })

      es.addEventListener('renew', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data) as { phoneId?: string }
          const nextPhone = data.phoneId || phoneId
          es.close()
          if (esRef.current === es) esRef.current = null
          renewTimeoutRef.current = setTimeout(() => {
            openInternalRef.current?.(nextPhone, undefined, true)
          }, 120)
        } catch {}
      })

      es.addEventListener('connected', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data) as {
            phoneId?: string
            orgPhone?: string | null
            displayName?: string | null
          }
          stopStream()
          const resolvedId = data.phoneId || phoneId
          const orgPhone = data.orgPhone ?? null
          setActivePhoneId(resolvedId)
          setConnectedPhone(orgPhone)
          setQrDataUrl(null)
          setPairingCode(null)
          setStage('connected')
          setStatusMessage(
            orgPhone ? `WhatsApp connected (+${orgPhone})!` : 'WhatsApp device connected!',
          )

          if (orgPhone) {
            void fetch('/api/settings/whatsapp/phone', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'save_phone', phone: orgPhone }),
            }).catch(() => {})
          }

          onConnectedRef.current?.({
            phoneId: resolvedId,
            orgPhone,
            displayName: data.displayName ?? null,
          })
        } catch {}
      })

      es.addEventListener('error', (e: Event) => {
        const msgEv = e as MessageEvent
        if (typeof msgEv.data === 'string' && msgEv.data.startsWith('{')) {
          try {
            const parsed = JSON.parse(msgEv.data) as { message?: string }
            stopStream()
            setStage('error')
            setStatusMessage(parsed.message || 'Could not start WhatsApp pairing session')
            return
          } catch {}
        }
      })
    },
    [stopStream],
  )

  useEffect(() => {
    openInternalRef.current = openInternal
  }, [openInternal])

  const startQrStream = useCallback(
    (phoneId: string) => {
      openInternal(phoneId || 'auto')
    },
    [openInternal],
  )

  const startPairingStream = useCallback(
    (phoneId: string, rawPhoneNumber: string) => {
      const digits = rawPhoneNumber.replace(/\D/g, '')
      if (digits.length < 7 || digits.length > 15) {
        setStage('error')
        setStatusMessage(
          'Enter a valid WhatsApp number with country code (7–15 digits, e.g. 919876543210).',
        )
        return
      }
      openInternal(phoneId || 'auto', digits)
    },
    [openInternal],
  )

  useEffect(() => {
    if (stage !== 'qr_ready') return
    const timer = setInterval(() => {
      setExpiresIn((s) => (s > 1 ? s - 1 : 25))
    }, 1000)
    return () => clearInterval(timer)
  }, [stage, qrDataUrl])

  useEffect(() => {
    return () => {
      stopStream()
    }
  }, [stopStream])

  return {
    activePhoneId,
    qrDataUrl,
    pairingCode,
    stage,
    statusMessage,
    expiresIn,
    connectedPhone,
    startQrStream,
    startPairingStream,
    stopStream,
  }
}
