import { describe, expect, it } from 'vitest'
import { renderNativeFramePng } from '../src/browser-shot.js'
import { renderSvgToPng } from '../src/preview.js'
import { runWithSignal } from '../src/signal.js'

describe('browser cancellation', () => {
  it('does not spawn a browser for an already-aborted native render', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled-native'))
    await expect(renderNativeFramePng({
      browserPath: '/nonexistent-browser',
      baseUrl: 'http://127.0.0.1:1',
      cookieValue: 'x',
      fileId: 'file',
      pageId: 'page',
      frameId: 'frame',
      scale: 1,
    }, { signal: controller.signal })).rejects.toThrow('cancelled-native')
  })

  it('stops a preview render when the ambient signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled-preview'))
    await expect(runWithSignal(controller.signal, () => renderSvgToPng({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      width: 10,
      height: 10,
      path: '/tmp/unused-penpot-preview.png',
      browserPath: '/nonexistent-browser',
    }))).rejects.toThrow('cancelled-preview')
  })
})
