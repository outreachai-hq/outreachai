'use client'

import { useRef, useState } from 'react'
import { FileText, Link2, Loader2, Mic, Paperclip, Square, X } from 'lucide-react'
import { useToast } from '@/components/ToastProvider'

export interface WaAttachedMedia {
  mediaUrl: string
  mediaType: 'document' | 'image' | 'ptt' | 'audio' | 'video'
  mediaFilename: string
  durationSec?: number | null
}

interface WhatsAppMediaBarProps {
  value: WaAttachedMedia | null
  onChange: (next: WaAttachedMedia | null) => void
  compact?: boolean
}

const MAX_MEDIA_VAULT_BYTES = 4 * 1024 * 1024
const MAX_VAULT_LIMIT_ERROR =
  'File exceeds 4 MB Media Vault limit — compress or paste an external HTTPS link'

export default function WhatsAppMediaBar({
  value,
  onChange,
  compact = false,
}: WhatsAppMediaBarProps) {
  const { toast } = useToast()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const [uploading, setUploading] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [showUrlBox, setShowUrlBox] = useState(false)
  const [externalUrl, setExternalUrl] = useState('')
  const [inlineError, setInlineError] = useState<string | null>(null)

  async function uploadFile(file: File | Blob, explicitName?: string, explicitType?: string, durationSec?: number) {
    if (file.size > MAX_MEDIA_VAULT_BYTES) {
      setInlineError(MAX_VAULT_LIMIT_ERROR)
      setShowUrlBox(true)
      toast({
        title: 'File exceeds 4 MB limit',
        description: MAX_VAULT_LIMIT_ERROR,
        variant: 'error',
      })
      return
    }

    setInlineError(null)
    setUploading(true)
    try {
      const form = new FormData()
      const fname = explicitName || (file instanceof File ? file.name : `voice-note-${Date.now()}.webm`)
      form.append('file', file, fname)
      if (explicitType) form.append('mediaType', explicitType)
      if (typeof durationSec === 'number') form.append('durationSec', String(durationSec))

      const res = await fetch('/api/v2/wa/media/upload', {
        method: 'POST',
        body: form,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success || !json.data?.publicUrl) {
        const errMsg = json.message || MAX_VAULT_LIMIT_ERROR
        setInlineError(errMsg)
        toast({
          title: 'Media upload failed',
          description: errMsg,
          variant: 'error',
        })
        return
      }
      setInlineError(null)
      onChange({
        mediaUrl: json.data.publicUrl,
        mediaType: json.data.mediaType || 'document',
        mediaFilename: json.data.fileName || fname,
        durationSec: json.data.durationSec ?? durationSec ?? null,
      })
      toast({
        title: explicitType === 'ptt' ? 'Voice Note Ready!' : 'Attachment Uploaded!',
        description: `${json.data.fileName || fname} stored in Media Vault.`,
        variant: 'success',
      })
    } finally {
      setUploading(false)
    }
  }

  async function handleStartRecording() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast({
        title: 'Microphone unavailable',
        description: 'Browser microphone access is not available in this context.',
        variant: 'error',
      })
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferredMime =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
          ? 'audio/ogg;codecs=opus'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : ''
      const rec = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream)
      chunksRef.current = []
      const startedAt = Date.now()
      setRecordSeconds(0)
      setRecording(true)

      timerRef.current = setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - startedAt) / 1000))
      }, 500)

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      rec.onstop = () => {
        if (timerRef.current) clearInterval(timerRef.current)
        stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        const dur = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
        const mime = rec.mimeType || 'audio/webm'
        const ext = mime.includes('ogg') ? 'ogg' : 'webm'
        const blob = new Blob(chunksRef.current, { type: mime })
        void uploadFile(blob, `voice-note-${Date.now()}.${ext}`, 'ptt', dur)
      }

      recorderRef.current = rec
      rec.start()
    } catch {
      toast({
        title: 'Microphone permission denied',
        description: 'Allow microphone access to record a WhatsApp voice note.',
        variant: 'error',
      })
    }
  }

  function handleStopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop()
    }
  }

  function handleAttachExternalUrl() {
    const trimmed = externalUrl.trim()
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
      toast({
        title: 'Valid https:// URL required',
        description: 'Paste a public PDF, image, or audio URL.',
        variant: 'error',
      })
      return
    }
    const lower = trimmed.toLowerCase()
    const guessedType: WaAttachedMedia['mediaType'] = /\.(png|jpe?g|gif|webp)(\?|$)/.test(lower)
      ? 'image'
      : /\.(ogg|mp3|m4a|wav)(\?|$)/.test(lower)
        ? 'ptt'
        : 'document'
    const guessedName = trimmed.includes('/api/v2/wa/media/')
      ? 'vault-media-attachment.pdf'
      : trimmed.split('/').pop()?.split('?')[0] || 'external-attachment.pdf'
    setInlineError(null)
    onChange({
      mediaUrl: trimmed,
      mediaType: guessedType,
      mediaFilename: guessedName,
    })
    setExternalUrl('')
    setShowUrlBox(false)
  }

  return (
    <div className="space-y-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,image/*,audio/*,video/mp4,.doc,.docx"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void uploadFile(f)
          e.target.value = ''
        }}
      />

      {value ? (
        <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-1.5 text-xs">
          <FileText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 shrink-0" />
          <span className="font-semibold text-emerald-900 dark:text-emerald-200 truncate max-w-[220px]">
            {value.mediaType === 'ptt'
              ? `🎙️ Voice Note${value.durationSec ? ` (${value.durationSec}s)` : ''}`
              : value.mediaFilename}
          </span>
          {value.mediaType === 'ptt' && (
            <audio src={value.mediaUrl} controls className="h-6 max-w-[160px]" />
          )}
          <button
            type="button"
            onClick={() => {
              setInlineError(null)
              onChange(null)
            }}
            title="Remove attachment"
            className="text-gray-500 dark:text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={uploading || recording}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-gray-700 dark:text-gray-200 cursor-pointer"
          >
            {uploading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Paperclip className="w-3 h-3 text-[#128C7E]" />
            )}
            {compact ? 'PDF / Image' : 'Attach PDF / Image'}
          </button>

          {recording ? (
            <button
              type="button"
              onClick={handleStopRecording}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600 text-white animate-pulse cursor-pointer"
            >
              <Square className="w-3 h-3" />
              Stop &amp; Attach ({recordSeconds}s)
            </button>
          ) : (
            <button
              type="button"
              disabled={uploading}
              onClick={() => void handleStartRecording()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-gray-700 dark:text-gray-200 cursor-pointer"
            >
              <Mic className="w-3 h-3 text-[#128C7E]" />
              {compact ? 'Voice Note' : 'Record Voice Note'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowUrlBox((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 cursor-pointer"
          >
            <Link2 className="w-3 h-3" />
            Media URL
          </button>
        </div>
      )}

      {inlineError && (
        <p role="alert" className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
          {inlineError}
        </p>
      )}

      {showUrlBox && !value && (
        <div className="flex items-center gap-1.5 pt-0.5">
          <input
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://example.com/pitch-deck.pdf"
            className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1 text-xs"
          />
          <button
            type="button"
            onClick={handleAttachExternalUrl}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white cursor-pointer"
          >
            Attach
          </button>
        </div>
      )}
    </div>
  )
}
