import * as http from 'http'
import * as https from 'https'
import * as net from 'net'
import * as fs from 'fs'
import * as path from 'path'
import * as tls from 'tls'

export type TokenUpdatePayload = {
  model: 'claude' | 'openai'
  inputTokens: number
  outputTokens: number
  timestamp: number
}

type UpdateCallback = (data: TokenUpdatePayload) => void

let proxyServer: http.Server | null = null

const ANTHROPIC_HOST = 'api.anthropic.com'
const OPENAI_HOST = 'api.openai.com'

function parseChunkedBody(chunks: Buffer[]): string {
  try {
    return Buffer.concat(chunks).toString('utf8')
  } catch {
    return ''
  }
}

function extractUsageFromBody(body: string): { inputTokens: number; outputTokens: number } | null {
  try {
    // Handle streaming SSE responses
    if (body.includes('data: ')) {
      let inputTokens = 0
      let outputTokens = 0
      const lines = body.split('\n')
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const json = line.slice(6).trim()
        if (json === '[DONE]') continue
        try {
          const obj = JSON.parse(json)
          // Anthropic streaming: message_delta with usage
          if (obj.type === 'message_delta' && obj.usage) {
            outputTokens += obj.usage.output_tokens || 0
          }
          if (obj.type === 'message_start' && obj.message?.usage) {
            inputTokens += obj.message.usage.input_tokens || 0
          }
          // OpenAI streaming: final chunk with usage
          if (obj.usage) {
            if (obj.usage.prompt_tokens) inputTokens = obj.usage.prompt_tokens
            if (obj.usage.completion_tokens) outputTokens = obj.usage.completion_tokens
          }
        } catch {
          // skip unparseable chunks
        }
      }
      if (inputTokens > 0 || outputTokens > 0) return { inputTokens, outputTokens }
      return null
    }

    // Non-streaming JSON response
    const parsed = JSON.parse(body)
    const usage = parsed.usage
    if (!usage) return null

    // Anthropic: input_tokens / output_tokens
    if ('input_tokens' in usage) {
      return {
        inputTokens: usage.input_tokens || 0,
        outputTokens: usage.output_tokens || 0,
      }
    }
    // OpenAI: prompt_tokens / completion_tokens
    if ('prompt_tokens' in usage) {
      return {
        inputTokens: usage.prompt_tokens || 0,
        outputTokens: usage.completion_tokens || 0,
      }
    }
  } catch {
    // ignore parse errors
  }
  return null
}

function forwardRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  targetHost: string,
  model: 'claude' | 'openai',
  onUpdate: UpdateCallback
) {
  const options: https.RequestOptions = {
    hostname: targetHost,
    port: 443,
    path: req.url,
    method: req.method,
    headers: { ...req.headers, host: targetHost },
  }

  const proxyReq = https.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode || 200, proxyRes.headers)

    const chunks: Buffer[] = []
    proxyRes.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      res.write(chunk)
    })

    proxyRes.on('end', () => {
      res.end()
      const body = parseChunkedBody(chunks)
      const usage = extractUsageFromBody(body)
      if (usage) {
        onUpdate({
          model,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          timestamp: Date.now(),
        })
      }
    })
  })

  proxyReq.on('error', (err) => {
    console.error(`[TokenBar Proxy] Request error:`, err.message)
    if (!res.headersSent) {
      res.writeHead(502)
    }
    res.end(`Proxy error: ${err.message}`)
  })

  req.pipe(proxyReq)
}

export function startProxyServer(onUpdate: UpdateCallback): void {
  proxyServer = http.createServer((req, res) => {
    const host = req.headers.host || ''

    if (host.includes(ANTHROPIC_HOST)) {
      forwardRequest(req, res, ANTHROPIC_HOST, 'claude', onUpdate)
    } else if (host.includes(OPENAI_HOST)) {
      forwardRequest(req, res, OPENAI_HOST, 'openai', onUpdate)
    } else {
      // Pass through unknown hosts unchanged
      res.writeHead(200)
      res.end('Token Bar proxy: unrecognized host, request not forwarded.')
    }
  })

  // Handle CONNECT tunneling (HTTPS proxy)
  proxyServer.on('connect', (req, clientSocket, head) => {
    const [hostname, portStr] = (req.url || '').split(':')
    const port = parseInt(portStr || '443', 10)

    const isAnthropic = hostname === ANTHROPIC_HOST
    const isOpenAI = hostname === OPENAI_HOST
    const targetModel: 'claude' | 'openai' = isAnthropic ? 'claude' : 'openai'

    const serverSocket = net.connect(port, hostname, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      serverSocket.write(head)

      if (isAnthropic || isOpenAI) {
        // Intercept TLS to read response body
        // We pass data through and sniff for usage JSON in the stream
        const clientChunks: Buffer[] = []
        const serverChunks: Buffer[] = []

        serverSocket.on('data', (chunk: Buffer) => {
          serverChunks.push(chunk)
          clientSocket.write(chunk)

          // Try to find usage JSON as data accumulates
          const body = Buffer.concat(serverChunks).toString('utf8')
          const usage = extractUsageFromBody(body)
          if (usage && (usage.inputTokens > 0 || usage.outputTokens > 0)) {
            onUpdate({
              model: targetModel,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              timestamp: Date.now(),
            })
            // Clear to avoid double-counting
            serverChunks.length = 0
          }
        })

        clientSocket.on('data', (chunk: Buffer) => {
          clientChunks.push(chunk)
          serverSocket.write(chunk)
        })
      } else {
        serverSocket.pipe(clientSocket)
        clientSocket.pipe(serverSocket)
      }
    })

    serverSocket.on('error', (err) => {
      console.error('[TokenBar Proxy] CONNECT error:', err.message)
      clientSocket.destroy()
    })

    clientSocket.on('error', () => serverSocket.destroy())
  })

  proxyServer.listen(8080, '127.0.0.1', () => {
    console.log('[TokenBar Proxy] Listening on http://127.0.0.1:8080')
  })

  proxyServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.warn('[TokenBar Proxy] Port 8080 already in use — proxy not started.')
    } else {
      console.error('[TokenBar Proxy] Server error:', err.message)
    }
  })
}

export function stopProxyServer(): void {
  proxyServer?.close()
  proxyServer = null
}
