import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiBackend, normalizeBase, PenpotApiError } from '../src/api-backend.js'

const calls: Array<{ url: string; auth: string; accept: string; cookie: string; body: string }> = []
let server: Server | undefined

const start = async (handler: (call: { url: string; auth: string; accept: string; cookie: string; body: string }, response: import('node:http').ServerResponse) => void): Promise<string> => {
  calls.length = 0
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk.toString('latin1') })
    request.on('end', () => {
      const call = {
        url: request.url ?? '',
        auth: request.headers.authorization ?? '',
        accept: request.headers.accept ?? '',
        cookie: request.headers.cookie ?? '',
        body,
      }
      calls.push(call)
      handler(call, response)
    })
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${address.port}`
}

afterEach(async () => {
  await new Promise<void>((resolve) => { if (server === undefined) resolve(); else server.close(() => resolve()) })
  server = undefined
})

describe('cancellation', () => {
  it('passes the execution signal to fetch and aborts the call', async () => {
    const controller = new AbortController()
    let seen: AbortSignal | undefined
    const backend = createApiBackend({
      apiUrl: 'http://penpot.example.test',
      token: 'tok',
      signal: controller.signal,
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        seen = init?.signal ?? undefined
        return await new Promise<Response>((_resolve, reject) => {
          bySignal(init?.signal ?? undefined, () => reject(new Error('aborted by test')))
        })
      }) as typeof fetch,
    })
    const pending = backend.listTeams()
    controller.abort()
    await expect(pending).rejects.toThrow(/aborted/i)
    expect(seen).toBe(controller.signal)
  })
})

function bySignal(signal: AbortSignal | undefined, onAbort: () => void): void {
  if (signal === undefined) return
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
}

const json = (response: import('node:http').ServerResponse, body: unknown) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

describe('api backend', () => {
  it('normalizes any pasted URL form', () => {
    expect(normalizeBase('http://h:8090')).toBe('http://h:8090')
    expect(normalizeBase('http://h:8090/')).toBe('http://h:8090')
    expect(normalizeBase('http://h:8090/api/rpc/')).toBe('http://h:8090')
  })

  it('sends the token, a JSON accept header and kebab-case payloads', async () => {
    const base = await start((_call, response) => json(response, []))
    const backend = createApiBackend({ apiUrl: `${base}/api/rpc`, token: 'tok' })
    await backend.listFiles('project-1')
    expect(calls[0]?.url).toBe('/api/rpc/command/get-project-files')
    expect(calls[0]?.auth).toBe('Token tok')
    expect(calls[0]?.accept).toBe('application/json')
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ 'project-id': 'project-1' })
  })

  it('scopes a file search to a team', async () => {
    const base = await start((_call, response) => json(response, []))
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    await backend.searchFiles('team-1', 'chat')
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ 'team-id': 'team-1', 'search-term': 'chat' })
  })

  it('reduces list results to id and name', async () => {
    const base = await start((_call, response) => json(response, [{ id: 'a', name: 'A', extra: 1 }]))
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    expect(await backend.listTeams()).toEqual([{ id: 'a', name: 'A' }])
  })

  it('surfaces a refusal as PenpotApiError with the status', async () => {
    const base = await start((_call, response) => {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ message: 'no' }))
    })
    const backend = createApiBackend({ apiUrl: base, token: 'bad' })
    await expect(backend.listTeams()).rejects.toMatchObject({ name: 'PenpotApiError', status: 401 })
    await expect(backend.listTeams()).rejects.toBeInstanceOf(PenpotApiError)
  })

  it('reads a page and maps a comment thread', async () => {
    const base = await start((call, response) => {
      if (call.url.includes('get-page')) {
        json(response, { id: 'page-1', name: 'Page 1', objects: { a: { id: 'a', name: 'A', type: 'rect', x: 0, y: 0, width: 1, height: 1 } } })
        return
      }
      if (call.url.includes('get-comment-threads')) {
        json(response, [{ id: 'thread-1', seqn: 2, content: 'Fix the label', isResolved: false, pageId: 'page-1', frameId: 'frame-1', position: { x: 3, y: 4 }, ownerFullname: 'Vlad', countComments: 1 }])
        return
      }
      json(response, [])
    })
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    expect(await backend.page('file-1', 'page-1')).toEqual({ id: 'page-1', name: 'Page 1', objects: { a: { id: 'a', name: 'A', type: 'rect', x: 0, y: 0, width: 1, height: 1 } } })
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ 'file-id': 'file-1', 'page-id': 'page-1' })
    expect(await backend.commentThreads('file-1')).toEqual([{ id: 'thread-1', seqn: 2, content: 'Fix the label', isResolved: false, pageId: 'page-1', frameId: 'frame-1', position: { x: 3, y: 4 }, ownerFullname: 'Vlad', countComments: 1 }])
  })

  it('reads file data with the token library', async () => {
    const base = await start((_call, response) => json(response, { id: 'file-1', name: 'Design', revn: 3, vern: 1, projectId: 'p', teamId: 't', data: { pages: ['page-1'], pagesIndex: { 'page-1': { id: 'page-1', name: 'Page 1', objects: {} } }, tokensLib: { Base: {} } } }))
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    expect(await backend.fileData('file-1')).toMatchObject({ id: 'file-1', name: 'Design', revn: 3, data: { pages: ['page-1'] } })
    expect(calls[0]?.url).toBe('/api/rpc/command/get-file')
  })

  it('creates, duplicates and clones files', async () => {
    const base = await start((call, response) => {
      if (call.url.includes('clone-template')) {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end('event: progress\ndata: {"~:section":"~:v1/files"}\n\nevent: end\ndata: {"~#set":["~u00000000-0000-0000-0000-000000000003"]}\n\n')
        return
      }
      if (call.url.includes('get-file-summary')) {
        json(response, { id: '00000000-0000-0000-0000-000000000003', name: 'Cloned template' })
        return
      }
      if (call.url.includes('create-project')) {
        json(response, { id: 'proj-1', name: 'New project' })
        return
      }
      json(response, { id: 'file-1', name: 'New file' })
    })
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    expect(await backend.createProject({ teamId: 'team-1', name: 'New project' })).toEqual({ id: 'proj-1', name: 'New project' })
    expect(await backend.createFile({ projectId: 'proj-1', name: 'New file' })).toEqual({ id: 'file-1', name: 'New file' })
    expect(await backend.duplicateFile({ fileId: 'file-1' })).toEqual({ id: 'file-1', name: 'New file' })
    expect(await backend.cloneTemplate({ projectId: 'proj-1', templateId: 'welcome' })).toEqual([{ id: '00000000-0000-0000-0000-000000000003', name: 'Cloned template' }])
    expect(calls.at(-1)?.url).toBe('/api/rpc/command/get-file-summary')
  })

  it('writes through update-file with a session id', async () => {
    const base = await start((_call, response) => json(response, []))
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    const changes = [{ type: 'add-obj', id: 'shape-1' }]
    expect(await backend.updateFile({ fileId: 'file-1', revn: 4, vern: 1, changes })).toEqual([])
    const body = JSON.parse(calls[0]?.body ?? '{}')
    expect(calls[0]?.url).toBe('/api/rpc/command/update-file')
    expect(body).toMatchObject({ id: 'file-1', revn: 4, vern: 1, changes })
    expect(body['session-id']).toMatch(/^[0-9a-f-]{36}$/u)
  })

  it('creates, replies to and resolves comment threads', async () => {
    const base = await start((call, response) => {
      if (call.url.includes('create-comment-thread')) {
        json(response, { id: 'thread-1' })
        return
      }
      if (call.url.includes('create-comment')) {
        json(response, { id: 'comment-1' })
        return
      }
      response.writeHead(204)
      response.end()
    })
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    expect(await backend.createCommentThread({ fileId: 'file-1', pageId: 'page-1', frameId: 'frame-1', x: 10, y: 20, content: 'Review this' })).toEqual({ id: 'thread-1' })
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ 'file-id': 'file-1', 'page-id': 'page-1', 'frame-id': 'frame-1', position: { x: 10, y: 20 }, content: 'Review this' })
    expect(await backend.createComment({ threadId: 'thread-1', content: 'Done' })).toEqual({ id: 'comment-1' })
    await backend.setCommentThreadResolved({ threadId: 'thread-1', resolved: true })
    expect(JSON.parse(calls[2]?.body ?? '{}')).toEqual({ id: 'thread-1', 'is-resolved': true })
  })

  it('uploads media from a path and creates media from a URL', async () => {
    const base = await start((call, response) => {
      if (call.url.includes('upload-file-media-object')) {
        json(response, { id: 'media-1', mediaId: 'storage-1', width: 400, height: 300, mtype: 'image/png', name: 'Cover' })
        return
      }
      json(response, { id: 'media-2', mediaId: 'storage-2', width: 10, height: 20, mtype: 'image/jpeg', name: 'Url image' })
    })
    const dir = await mkdtemp(join(tmpdir(), 'penpot-media-'))
    try {
      const file = join(dir, 'cover.png')
      await writeFile(file, 'pngbytes')
      const backend = createApiBackend({ apiUrl: base, token: 'tok' })
      expect(await backend.uploadMedia({ fileId: 'file-1', path: file, name: 'Cover' })).toMatchObject({ id: 'media-1', width: 400, height: 300, mtype: 'image/png' })
      expect(calls[0]?.body).toContain('name="content"; filename="cover.png"')
      expect(calls[0]?.body).toContain('Content-Type: image/png')
      expect(await backend.createMediaFromUrl({ fileId: 'file-1', url: 'https://example.test/x.jpg' })).toMatchObject({ id: 'media-2', width: 10, height: 20 })
      expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ 'file-id': 'file-1', 'is-local': false, url: 'https://example.test/x.jpg' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('edits and deletes comments', async () => {
    const base = await start((_call, response) => {
      response.writeHead(204)
      response.end()
    })
    const backend = createApiBackend({ apiUrl: base, token: 'tok' })
    await backend.updateComment({ commentId: 'comment-1', content: 'Updated' })
    await backend.deleteComment({ commentId: 'comment-1' })
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ id: 'comment-1', content: 'Updated' })
    expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ id: 'comment-1' })
  })

  it('logs in and hands the frame to the native renderer', async () => {
    const base = await start((call, response) => {
      if (call.url.includes('login-with-password')) {
        response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'auth-token=session-1; Path=/; HttpOnly' })
        response.end(JSON.stringify({ id: 'profile-1', fullname: 'Tester' }))
        return
      }
      response.writeHead(404)
      response.end()
    })
    let renderInput: Record<string, unknown> | undefined
    const backend = createApiBackend({
      apiUrl: base,
      token: 'tok',
      renderFramePng: async (input) => {
        renderInput = input as unknown as Record<string, unknown>
        return new TextEncoder().encode('PNGDATA')
      },
    })
    const bytes = await backend.exportFramePng({
      fileId: 'file-1', pageId: 'page-1', frameId: 'frame-1', name: 'Frame', scale: 2,
      email: 'export@example.com', password: 'secret', browserPath: '/browser',
    })
    expect(Buffer.from(bytes).toString()).toBe('PNGDATA')
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ email: 'export@example.com', password: 'secret' })
    expect(calls[0]?.auth).toBe('')
    expect(renderInput).toMatchObject({
      browserPath: '/browser',
      baseUrl: base,
      cookieValue: 'session-1',
      fileId: 'file-1',
      pageId: 'page-1',
      frameId: 'frame-1',
      scale: 2,
    })
  })

  it('reads the SSE export URL and the SSE import id', async () => {
    let downloadUrl = ''
    const base = await start((call, response) => {
      if (call.url.includes('export-binfile')) {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end([
          'event: progress',
          'data: {"~:section":"~:file"}',
          '',
          'event: end',
          `data: ${JSON.stringify({ '~#uri': downloadUrl })}`,
          '',
        ].join('\n'))
        return
      }
      if (call.url === '/download') {
        response.writeHead(200, { 'content-type': 'application/zip' })
        response.end(Buffer.from('BINFILE'))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end([
        'event: progress',
        'data: {"~:section":"~:file"}',
        '',
        'event: end',
        'data: ["~u00000000-0000-0000-0000-000000000002"]',
        '',
      ].join('\n'))
    })
    downloadUrl = `${base}/download`
    const dir = await mkdtemp(join(tmpdir(), 'penpot-plugin-'))
    try {
      const backend = createApiBackend({ apiUrl: base, token: 'tok' })
      const bytes = await backend.exportFile('file-1')
      expect(Buffer.from(bytes).toString()).toBe('BINFILE')

      const path = join(dir, 'x.penpot')
      await writeFile(path, 'zipbytes')
      const result = await backend.importFile({ path, projectId: 'proj-1', name: 'Design' })
      expect(result.id).toBe('00000000-0000-0000-0000-000000000002')
      const upload = calls.at(-1)
      expect(upload?.body).toContain('name="project-id"')
      expect(upload?.body).toContain('name="file"; filename="x.penpot"')
      expect(await readFile(path, 'utf8')).toBe('zipbytes')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
