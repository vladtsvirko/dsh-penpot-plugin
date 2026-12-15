/**
 * Direct HTTP backend: Penpot's own RPC, authenticated with an access token.
 *
 * @module dsh-penpot-plugin/api-backend
 */

import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { renderNativeFramePng } from './browser-shot.js'
import { currentSignal } from './signal.js'
import type {
  PenpotBackend,
  PenpotMedia,
  PenpotComment,
  PenpotCommentThread,
  PenpotFileData,
  PenpotFileSummary,
  PenpotLibrary,
  PenpotPage,
  PenpotRef,
  PenpotShape,
  PenpotSnapshot,
  PenpotTemplate,
} from './backend.js'

export interface ApiBackendOptions {
  apiUrl: string
  token: string
  /** Cancellation signal for the tool execution; defaults to the ambient one. */
  signal?: AbortSignal
  /** Injectable for tests. */
  fetchImpl?: typeof fetch
  /** Injectable for tests; production uses the headless render page. */
  renderFramePng?: typeof renderNativeFramePng
}

/** Strip a trailing /api/rpc or slash so any pasted form works. */
export function normalizeBase(url: string): string {
  return url.replace(/\/+$/, '').replace(/\/api\/rpc$/, '')
}

export class PenpotApiError extends Error {
  readonly status: number
  constructor(status: number, detail: string) {
    super(`Penpot answered ${String(status)}${detail === '' ? '' : `: ${detail}`}`)
    this.name = 'PenpotApiError'
    this.status = status
  }
}

const asRefs = (value: unknown): PenpotRef[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item) => ({ id: String(item['id'] ?? ''), name: String(item['name'] ?? '') }))
}

/**
 * Penpot's export/import endpoints answer as Server-Sent Events, and the event
 * data is transit-encoded even when the request asked for JSON. The only
 * markers these endpoints emit are `~:` (keyword key) and `~u` (uuid), so a
 * small normalizer is enough and avoids a transit dependency.
 */
export const decodeTransit = (value: unknown): unknown => {
  if (typeof value === 'string') {
    if (value.startsWith('~u')) return value.slice(2)
    if (value.startsWith('~:')) return value.slice(2)
    if (value.startsWith('~#')) return value.slice(2)
    return value
  }
  if (Array.isArray(value)) return value.map(decodeTransit)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key.startsWith('~:') || key.startsWith('~#') ? key.slice(2) : key,
        decodeTransit(item),
      ]),
    )
  }
  return value
}

/** Read an SSE body into `{ event, data }` records, ignoring comments. */
export const readSse = async (response: Response): Promise<Array<{ event: string; data: unknown }>> => {
  const text = await response.text()
  const events: Array<{ event: string; data: unknown }> = []
  for (const block of text.split(/\r?\n\r?\n/)) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (data.length === 0) continue
    const raw = data.join('\n')
    let parsed: unknown = raw
    try {
      parsed = decodeTransit(JSON.parse(raw))
    } catch {
      // A non-JSON payload stays a string; the caller decides what it means.
    }
    events.push({ event, data: parsed })
  }
  return events
}

/** The payload of the last `end` event, or undefined when the stream had none. */
const lastEnd = (events: Array<{ event: string; data: unknown }>): unknown => {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.event === 'end') return events[index]?.data
  }
  return undefined
}

/**
 * The export end event is a plain URL in older Penpot builds and
 * `{"~#uri": "…"}` (decoded to `{ uri }`) in 2.18. Accept both, and the
 * undecoded key as a fallback.
 */
const exportUrl = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.length > 0) return value
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['uri', '~#uri']) {
      const candidate = record[key]
      if (typeof candidate === 'string' && candidate.length > 0) return candidate
    }
  }
  return undefined
}

const failOnErrorEvent = (events: Array<{ event: string; data: unknown }>): void => {
  const error = events.find((item) => item.event === 'error')
  if (error !== undefined) {
    throw new PenpotApiError(200, JSON.stringify(error.data).slice(0, 300))
  }
}

export function createApiBackend(options: ApiBackendOptions): PenpotBackend {
  const base = normalizeBase(options.apiUrl)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const renderFrame = options.renderFramePng ?? renderNativeFramePng
  const signal = options.signal ?? currentSignal()
  const headers = { authorization: `Token ${options.token}`, accept: 'application/json' }

  const rpc = async (command: string, body: Record<string, unknown> = {}): Promise<Response> => {
    const response = await fetchImpl(`${base}/api/rpc/command/${command}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new PenpotApiError(response.status, text.slice(0, 300).trim())
    }
    return response
  }

  const rpcJson = async <T>(command: string, body: Record<string, unknown> = {}): Promise<T> => {
    return await (await rpc(command, body)).json() as T
  }

  return {
    kind: 'api',
    label: `api ${base}`,

    async listTeams() {
      return asRefs(await (await rpc('get-teams')).json())
    },

    async listProjects(teamId) {
      const command = teamId === undefined ? 'get-all-projects' : 'get-projects'
      return asRefs(await (await rpc(command, teamId === undefined ? {} : { 'team-id': teamId })).json())
    },

    async listFiles(projectId) {
      return asRefs(await (await rpc('get-project-files', { 'project-id': projectId })).json())
    },

    async searchFiles(teamId, term) {
      return asRefs(await (await rpc('search-files', { 'team-id': teamId, 'search-term': term })).json())
    },

    async fileSummary(fileId) {
      const raw = await (await rpc('get-file-summary', { id: fileId })).json() as Record<string, unknown>
      const pages = Array.isArray(raw['pages']) ? asRefs(raw['pages']) : undefined
      return { id: String(raw['id'] ?? fileId), name: String(raw['name'] ?? ''), ...(pages === undefined ? {} : { pages }), raw }
    },

    async fileData(fileId) {
      const raw = await rpcJson<Record<string, unknown>>('get-file', { id: fileId })
      const data = (raw['data'] ?? {}) as Record<string, unknown>
      const pages = Array.isArray(data['pages']) ? data['pages'].map(String) : []
      const pagesIndex = (data['pagesIndex'] ?? {}) as Record<string, PenpotPage>
      return {
        id: String(raw['id'] ?? fileId),
        name: String(raw['name'] ?? ''),
        revn: Number(raw['revn'] ?? 0),
        vern: Number(raw['vern'] ?? 0),
        ...(typeof raw['projectId'] === 'string' ? { projectId: raw['projectId'] } : {}),
        ...(typeof raw['teamId'] === 'string' ? { teamId: raw['teamId'] } : {}),
        data: {
          pages,
          pagesIndex,
          ...(data['tokensLib'] === undefined ? {} : { tokensLib: data['tokensLib'] as Record<string, unknown> }),
          ...(data['typographies'] === undefined ? {} : { typographies: data['typographies'] as Record<string, unknown> }),
          ...(data['components'] === undefined ? {} : { components: data['components'] as Record<string, Record<string, unknown>> }),
        },
      }
    },

    async page(fileId, pageId, objectId) {
      const raw = await rpcJson<Record<string, unknown>>('get-page', {
        'file-id': fileId,
        ...(pageId === undefined ? {} : { 'page-id': pageId }),
        ...(objectId === undefined ? {} : { 'object-id': objectId }),
      })
      return {
        id: String(raw['id'] ?? pageId ?? ''),
        name: String(raw['name'] ?? ''),
        objects: (raw['objects'] ?? {}) as Record<string, PenpotShape>,
        ...(raw['flows'] === undefined ? {} : { flows: raw['flows'] as Record<string, Record<string, unknown>> }),
      }
    },

    async commentThreads(fileId) {
      const raw = await rpcJson<Array<Record<string, unknown>>>('get-comment-threads', { 'file-id': fileId })
      return raw.map((item): PenpotCommentThread => {
        const position = item['position']
        return {
          id: String(item['id'] ?? ''),
          seqn: Number(item['seqn'] ?? 0),
          content: String(item['content'] ?? ''),
          isResolved: Boolean(item['isResolved']),
          pageId: String(item['pageId'] ?? ''),
          ...(typeof item['pageName'] === 'string' ? { pageName: item['pageName'] } : {}),
          frameId: String(item['frameId'] ?? ''),
          ...(position !== null && typeof position === 'object' && 'x' in position && 'y' in position
            ? { position: { x: Number((position as { x: unknown }).x), y: Number((position as { y: unknown }).y) } }
            : {}),
          ...(typeof item['ownerFullname'] === 'string' ? { ownerFullname: item['ownerFullname'] } : {}),
          ...(typeof item['createdAt'] === 'string' ? { createdAt: item['createdAt'] } : {}),
          ...(typeof item['modifiedAt'] === 'string' ? { modifiedAt: item['modifiedAt'] } : {}),
          ...(typeof item['countComments'] === 'number' ? { countComments: item['countComments'] } : {}),
          ...(typeof item['countUnreadComments'] === 'number' ? { countUnreadComments: item['countUnreadComments'] } : {}),
        }
      })
    },

    async comments(threadId) {
      const raw = await rpcJson<Array<Record<string, unknown>>>('get-comments', { 'thread-id': threadId })
      return raw.map((item): PenpotComment => ({
        id: String(item['id'] ?? ''),
        threadId: String(item['threadId'] ?? threadId),
        content: String(item['content'] ?? ''),
        ...(typeof item['ownerFullname'] === 'string' ? { ownerFullname: item['ownerFullname'] } : {}),
        ...(typeof item['createdAt'] === 'string' ? { createdAt: item['createdAt'] } : {}),
      }))
    },

    async snapshots(fileId) {
      const raw = await rpcJson<Array<Record<string, unknown>>>('get-file-snapshots', { 'file-id': fileId })
      return raw.map((item): PenpotSnapshot => ({
        id: String(item['id'] ?? ''),
        ...(typeof item['label'] === 'string' ? { label: item['label'] } : {}),
        ...(typeof item['revn'] === 'number' ? { revn: item['revn'] } : {}),
        ...(typeof item['createdAt'] === 'string' ? { createdAt: item['createdAt'] } : {}),
        ...(typeof item['createdBy'] === 'string' ? { createdBy: item['createdBy'] } : {}),
      }))
    },

    async createSnapshot(fileId, label) {
      const raw = await rpcJson<Record<string, unknown>>('create-file-snapshot', {
        'file-id': fileId,
        ...(label === undefined || label.length === 0 ? {} : { label }),
      })
      return {
        id: String(raw['id'] ?? ''),
        ...(typeof raw['label'] === 'string' ? { label: raw['label'] } : {}),
        ...(typeof raw['revn'] === 'number' ? { revn: raw['revn'] } : {}),
        ...(typeof raw['createdAt'] === 'string' ? { createdAt: raw['createdAt'] } : {}),
        ...(typeof raw['createdBy'] === 'string' ? { createdBy: raw['createdBy'] } : {}),
      }
    },

    async libraries(fileId) {
      const raw = await rpcJson<Array<Record<string, unknown>>>('get-file-libraries', { 'file-id': fileId })
      return raw.map((item): PenpotLibrary => ({
        id: String(item['id'] ?? ''),
        name: String(item['name'] ?? ''),
        ...(typeof item['projectId'] === 'string' ? { projectId: item['projectId'] } : {}),
        ...(typeof item['syncedAt'] === 'string' ? { syncedAt: item['syncedAt'] } : {}),
        ...(typeof item['isIndirect'] === 'boolean' ? { isIndirect: item['isIndirect'] } : {}),
      }))
    },

    async templates() {
      const raw = await rpcJson<Array<Record<string, unknown>>>('get-builtin-templates')
      return raw.map((item): PenpotTemplate => ({
        id: String(item['id'] ?? ''),
        name: String(item['name'] ?? ''),
      }))
    },

    async createProject({ teamId, name }) {
      const raw = await rpcJson<Record<string, unknown>>('create-project', { 'team-id': teamId, name })
      return { id: String(raw['id'] ?? ''), name: String(raw['name'] ?? name) }
    },

    async createFile({ projectId, name }) {
      const raw = await rpcJson<Record<string, unknown>>('create-file', { 'project-id': projectId, name })
      return { id: String(raw['id'] ?? ''), name: String(raw['name'] ?? name) }
    },

    async uploadMedia({ fileId, path, name, isLocal }) {
      const bytes = await readFile(path)
      const extension = basename(path).split('.').pop()?.toLowerCase() ?? ''
      const mime = extension === 'png' ? 'image/png'
        : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
          : extension === 'webp' ? 'image/webp'
            : extension === 'gif' ? 'image/gif'
              : extension === 'svg' ? 'image/svg+xml'
                : 'application/octet-stream'
      const form = new FormData()
      form.set('file-id', fileId)
      form.set('is-local', String(isLocal ?? false))
      form.set('name', name ?? basename(path))
      form.set('content', new Blob([bytes], { type: mime }), basename(path))
      const response = await fetchImpl(`${base}/api/rpc/command/upload-file-media-object`, { method: 'POST', headers, body: form, signal })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new PenpotApiError(response.status, text.slice(0, 300).trim())
      }
      const raw = await response.json() as Record<string, unknown>
      return {
        id: String(raw['id'] ?? ''),
        ...(typeof raw['mediaId'] === 'string' ? { mediaId: raw['mediaId'] } : {}),
        width: Number(raw['width'] ?? 0),
        height: Number(raw['height'] ?? 0),
        ...(typeof raw['mtype'] === 'string' ? { mtype: raw['mtype'] } : {}),
        ...(typeof raw['name'] === 'string' ? { name: raw['name'] } : {}),
      }
    },

    async createMediaFromUrl({ fileId, url, name, isLocal }) {
      const raw = await rpcJson<Record<string, unknown>>('create-file-media-object-from-url', {
        'file-id': fileId,
        'is-local': isLocal ?? false,
        url,
        ...(name === undefined ? {} : { name }),
      })
      return {
        id: String(raw['id'] ?? ''),
        ...(typeof raw['mediaId'] === 'string' ? { mediaId: raw['mediaId'] } : {}),
        width: Number(raw['width'] ?? 0),
        height: Number(raw['height'] ?? 0),
        ...(typeof raw['mtype'] === 'string' ? { mtype: raw['mtype'] } : {}),
        ...(typeof raw['name'] === 'string' ? { name: raw['name'] } : {}),
      }
    },

    async duplicateFile({ fileId, name }) {
      const raw = await rpcJson<Record<string, unknown>>('duplicate-file', {
        'file-id': fileId,
        ...(name === undefined || name.length === 0 ? {} : { name }),
      })
      return { id: String(raw['id'] ?? ''), name: String(raw['name'] ?? '') }
    },

    async updateFile({ fileId, revn, vern, changes }) {
      return await rpcJson<unknown>('update-file', {
        id: fileId,
        'session-id': randomUUID(),
        revn,
        vern,
        changes,
      })
    },

    async createCommentThread({ fileId, pageId, frameId, x, y, content }) {
      const raw = await rpcJson<Record<string, unknown>>('create-comment-thread', {
        'file-id': fileId,
        'page-id': pageId,
        'frame-id': frameId,
        position: { x, y },
        content,
      })
      return { id: String(raw['id'] ?? '') }
    },

    async createComment({ threadId, content }) {
      const raw = await rpcJson<Record<string, unknown>>('create-comment', {
        'thread-id': threadId,
        content,
      })
      return { id: String(raw['id'] ?? '') }
    },

    async setCommentThreadResolved({ threadId, resolved }) {
      await rpc('update-comment-thread', { id: threadId, 'is-resolved': resolved })
    },

    async updateComment({ commentId, content }) {
      await rpc('update-comment', { id: commentId, content })
    },

    async deleteComment({ commentId }) {
      await rpc('delete-comment', { id: commentId })
    },

    async cloneTemplate({ projectId, templateId }) {
      const response = await rpc('clone-template', { 'project-id': projectId, 'template-id': templateId })
      const events = await readSse(response)
      failOnErrorEvent(events)
      const ids = new Set<string>()
      const collectIds = (value: unknown): void => {
        if (typeof value === 'string') {
          if (value.length > 0) ids.add(value)
          return
        }
        if (Array.isArray(value)) {
          for (const item of value) collectIds(item)
          return
        }
        if (value === null || typeof value !== 'object') return
        const record = value as Record<string, unknown>
        for (const key of ['id', 'fileId', 'file-id']) collectIds(record[key])
        for (const key of ['set', 'vector', 'list', 'files']) collectIds(record[key])
      }
      collectIds(lastEnd(events))
      if (ids.size === 0) {
        throw new PenpotApiError(response.status, 'the template clone finished without a file id')
      }
      const files: PenpotRef[] = []
      for (const id of ids) {
        const summary = await this.fileSummary(id)
        files.push({ id: summary.id, name: summary.name })
      }
      return files
    },

    async exportFramePng({ fileId, pageId, frameId, name, scale, email, password, browserPath }) {
      // Penpot's render page uses a browser session cookie, not the access token.
      const loginResponse = await fetchImpl(`${base}/api/rpc/command/login-with-password`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
        signal,
      })
      if (!loginResponse.ok) {
        const text = await loginResponse.text().catch(() => '')
        throw new PenpotApiError(loginResponse.status, text.slice(0, 300).trim())
      }
      const profile = await loginResponse.json() as Record<string, unknown>
      if (String(profile['id'] ?? '').length === 0) {
        throw new PenpotApiError(loginResponse.status, 'login returned no profile id')
      }
      const setCookies = typeof loginResponse.headers.getSetCookie === 'function'
        ? loginResponse.headers.getSetCookie()
        : [loginResponse.headers.get('set-cookie')].filter((value): value is string => value !== null)
      const authCookie = setCookies
        .map((value) => value.split(';')[0])
        .find((value): value is string => value !== undefined && value.startsWith('auth-token='))
      if (authCookie === undefined) {
        throw new PenpotApiError(loginResponse.status, 'login returned no auth-token session cookie')
      }
      const cookieValue = authCookie.slice('auth-token='.length)
      if (cookieValue.length === 0) {
        throw new PenpotApiError(loginResponse.status, 'login returned an empty session cookie')
      }
      return await renderFrame({
        browserPath,
        baseUrl: base,
        cookieValue,
        fileId,
        pageId,
        frameId,
        scale,
      }, { signal })
    },

    async exportFile(fileId) {
      // `export-binfile` streams SSE and ends with the URL of the exported zip.
      const response = await rpc('export-binfile', {
        'file-id': fileId,
        'include-libraries': false,
        'embed-assets': true,
      })
      const events = await readSse(response)
      failOnErrorEvent(events)
      const url = exportUrl(lastEnd(events))
      if (url === undefined) {
        throw new PenpotApiError(response.status, 'the export finished without a download URL')
      }
      const target = new URL(url, `${base}/`)
      // Penpot serves the export from its own /assets route, which requires the
      // token. A presigned third-party URL must not receive that token.
      const sameOrigin = target.origin === new URL(base).origin
      const download = await fetchImpl(target.toString(), sameOrigin ? { headers, signal } : { signal })
      if (!download.ok) {
        throw new PenpotApiError(download.status, `the export download failed (${String(download.status)})`)
      }
      return new Uint8Array(await download.arrayBuffer())
    },

    async importFile({ path, projectId, fileId, name }) {
      const bytes = await readFile(path)
      const form = new FormData()
      if (name !== undefined) form.set('name', name)
      if (projectId !== undefined) form.set('project-id', projectId)
      if (fileId !== undefined) form.set('file-id', fileId)
      form.set('file', new Blob([bytes], { type: 'application/octet-stream' }), basename(path))
      const response = await fetchImpl(`${base}/api/rpc/command/import-binfile`, { method: 'POST', headers, body: form, signal })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new PenpotApiError(response.status, text.slice(0, 300).trim())
      }
      // The stream ends with the id(s) of the imported file(s).
      const events = await readSse(response)
      failOnErrorEvent(events)
      const result = lastEnd(events)
      const first = Array.isArray(result) ? result[0] : result
      return { id: typeof first === 'string' && first.length > 0 ? first : undefined, raw: events }
    },
  }
}
