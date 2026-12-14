'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { MessageSquare, Share2, Mail, ChevronDown, ChevronUp, Copy, Check, Users } from 'lucide-react'

interface CapturedPost {
  id: string
  profileId: string
  profileName: string
  profileUrl: string | null
  postText: string
  postUrl: string | null
  postedAt: string | null
  likes: number | null
  comments: number | null
  twitterThread: string | null
  linkedinRepost: string | null
  newsletter: string | null
  createdAt: string
}

type Format = 'twitterThread' | 'linkedinRepost' | 'newsletter'

const FORMAT_META: Record<
  Format,
  { label: string; icon: React.ReactNode; activeClasses: string }
> = {
  twitterThread: {
    label: 'Twitter Thread',
    icon: <MessageSquare size={14} />,
    activeClasses: 'bg-sky-500 border-sky-500 text-white',
  },
  linkedinRepost: {
    label: 'LinkedIn Post',
    icon: <Share2 size={14} />,
    activeClasses: 'bg-[#0a66c2] border-[#0a66c2] text-white',
  },
  newsletter: {
    label: 'Newsletter',
    icon: <Mail size={14} />,
    activeClasses: 'bg-violet-600 border-violet-600 text-white',
  },
}

function PostCard({
  post,
  onTransformDone,
}: {
  post: CapturedPost
  onTransformDone: (id: string, format: Format, result: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [activeFormat, setActiveFormat] = useState<Format | null>(null)
  const [loading, setLoading] = useState<Format | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copiedFormat, setCopiedFormat] = useState<Format | null>(null)

  const transform = useCallback(
    async (format: Format) => {
      setActiveFormat(format)
      setError(null)
      const cached = post[format]
      if (cached) return

      setLoading(format)
      try {
        const res = await fetch(`/api/captured-posts/${post.id}/transform`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ format }),
        })
        if (res.ok) {
          const data = await res.json()
          onTransformDone(post.id, format, data[format])
        } else {
          const data = await res.json().catch(() => ({}))
          setError(data.error || 'Failed to generate — check your AI key in Settings.')
        }
      } catch {
        setError('Network error — check your connection.')
      } finally {
        setLoading(null)
      }
    },
    [post, onTransformDone]
  )

  const activeContent = activeFormat ? post[activeFormat] : null

  function copyText(text: string, format: Format) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedFormat(format)
      setTimeout(() => setCopiedFormat(null), 2000)
    })
  }

  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 mb-3 shadow-xs">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <a
            href={post.profileUrl || `https://www.linkedin.com/in/${post.profileId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-sm text-[#0a66c2] dark:text-blue-400 hover:underline break-words"
          >
            {post.profileName}
          </a>
          {post.postedAt && (
            <span className="text-[11px] text-gray-400 dark:text-gray-500">{post.postedAt}</span>
          )}
          {(post.likes != null || post.comments != null) && (
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {post.likes != null ? `${post.likes} likes` : ''}
              {post.likes != null && post.comments != null ? ' · ' : ''}
              {post.comments != null ? `${post.comments} comments` : ''}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-label={expanded ? 'Collapse post' : 'Expand post'}
          className="text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 p-1 rounded flex-shrink-0 transition-colors"
        >
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
      </div>

      {/* Post text preview */}
      <p className="text-[13px] text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-wrap break-words">
        {expanded
          ? post.postText
          : post.postText.slice(0, 200) + (post.postText.length > 200 ? '…' : '')}
      </p>
      {post.postText.length > 200 && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-1 text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}

      {/* Transform buttons */}
      <div className="flex flex-wrap gap-1.5 mt-3">
        {(Object.entries(FORMAT_META) as [Format, (typeof FORMAT_META)[Format]][]).map(
          ([fmt, meta]) => {
            const isActive = activeFormat === fmt
            return (
              <button
                key={fmt}
                type="button"
                onClick={() => transform(fmt)}
                disabled={loading === fmt}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors disabled:opacity-60 ${
                  isActive
                    ? meta.activeClasses
                    : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700'
                }`}
              >
                {meta.icon}
                {loading === fmt ? 'Generating…' : meta.label}
                {post[fmt] && !isActive && <span className="text-[10px] ml-0.5">✓</span>}
              </button>
            )
          }
        )}
      </div>

      {/* Generated content / error */}
      {activeFormat && (
        <div
          className={`mt-3 rounded-lg p-3 border ${
            error
              ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-800'
              : 'bg-gray-50 dark:bg-gray-800/60 border-gray-200 dark:border-gray-700'
          }`}
        >
          {error ? (
            <div className="flex items-center flex-wrap gap-2">
              <p className="text-xs text-red-600 dark:text-red-400 flex-1 min-w-0">❌ {error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  transform(activeFormat)
                }}
                className="flex-shrink-0 px-2.5 py-1 rounded text-[11px] font-semibold border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900 transition-colors"
              >
                Retry
              </button>
            </div>
          ) : activeContent ? (
            <>
              <div className="flex justify-end mb-1.5">
                <button
                  type="button"
                  onClick={() => copyText(activeContent, activeFormat)}
                  className="inline-flex items-center gap-1 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                >
                  {copiedFormat === activeFormat ? <Check size={12} /> : <Copy size={12} />}
                  {copiedFormat === activeFormat ? 'Copied!' : 'Copy'}
                </button>
              </div>
              <pre className="m-0 text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap break-words font-sans leading-relaxed">
                {activeContent}
              </pre>
            </>
          ) : (
            <p className="text-xs text-gray-400 dark:text-gray-500 text-center">Generating…</p>
          )}
        </div>
      )}
    </div>
  )
}

export default function CapturedPostsPage() {
  const { status } = useSession()
  const router = useRouter()
  const [posts, setPosts] = useState<CapturedPost[]>([])
  const [loading, setLoading] = useState(true)
  const [profileFilter, setProfileFilter] = useState('')

  const fetchPosts = useCallback(async () => {
    setLoading(true)
    const res = await fetch('/api/captured-posts')
    if (res.ok) {
      const data = await res.json()
      setPosts(data.posts ?? [])
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    if (status === 'authenticated') fetchPosts()
  }, [status, fetchPosts, router])

  const handleTransformDone = useCallback((id: string, format: Format, result: string) => {
    setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, [format]: result } : p)))
  }, [])

  // Unique profiles for the filter
  const profiles = Array.from(new Map(posts.map((p) => [p.profileId, p.profileName])).entries())

  if (status === 'loading' || loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <p className="text-sm text-gray-400 dark:text-gray-500">Loading…</p>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          Captured LinkedIn Posts
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Posts captured via the browser extension. Transform any post into a Twitter thread, LinkedIn repost, or newsletter section.
        </p>
      </div>

      {/* Filter bar */}
      {profiles.length > 1 && (
        <div className="flex items-center gap-2 mb-4 flex-wrap">
          <Users size={14} className="text-gray-500 dark:text-gray-400" />
          <span className="text-xs text-gray-500 dark:text-gray-400">Filter by person:</span>
          <button
            type="button"
            onClick={() => setProfileFilter('')}
            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
              !profileFilter
                ? 'bg-violet-600 border-violet-600 text-white'
                : 'bg-white dark:bg-gray-900 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            All ({posts.length})
          </button>
          {profiles.map(([profileId, profileName]) => {
            const count = posts.filter((p) => p.profileId === profileId).length
            const selected = profileFilter === profileId
            return (
              <button
                key={profileId}
                type="button"
                onClick={() => setProfileFilter(selected ? '' : profileId)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                  selected
                    ? 'bg-violet-600 border-violet-600 text-white'
                    : 'bg-white dark:bg-gray-900 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                {profileName} ({count})
              </button>
            )
          })}
        </div>
      )}

      {posts.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl text-center py-16 px-4 text-gray-500 dark:text-gray-400">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            No posts captured yet.
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Visit a LinkedIn profile and click <strong>&quot;Capture Posts&quot;</strong> in the extension panel.
          </p>
        </div>
      ) : (
        <div>
          {posts
            .filter((p) => !profileFilter || p.profileId === profileFilter)
            .map((post) => (
              <PostCard key={post.id} post={post} onTransformDone={handleTransformDone} />
            ))}
        </div>
      )}
    </div>
  )
}
