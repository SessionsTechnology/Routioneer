import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import helmet from 'helmet'
import { Server } from 'socket.io'
import { createSessionRevoker, readCookie, verifyToken } from './server/auth.js'
import { createApiRouter } from './server/api.js'
import { createDatabase } from './server/database.js'
import { createService, localDate } from './server/service.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const port = Number(process.env.PORT || 3001)
const host = process.env.HOST || '0.0.0.0'

function resolveTrustProxy(optionValue) {
  if (optionValue !== undefined) return optionValue
  const raw = (process.env.TRUST_PROXY || '').trim()
  if (!raw || raw.toLowerCase() === 'false' || raw === '0') return false
  if (raw.toLowerCase() === 'true') return true
  const hops = Number(raw)
  return Number.isInteger(hops) && hops > 0 ? hops : raw
}

export async function createApplication(options = {}) {
  const database = await createDatabase(options.databaseFile)
  const service = createService(database)
  const sessionRevoker = createSessionRevoker()
  const app = express()
  const server = createServer(app)
  const io = new Server(server, {
    cors: process.env.NODE_ENV === 'production' ? undefined : { origin: true, credentials: true },
  })

  const hasSocketSession = (socket, cookieNames, secret, scope) => {
    return cookieNames.some((cookieName) => {
      const token = readCookie(socket.handshake.headers.cookie, cookieName)
      const payload = verifyToken(token, secret, scope)
      return Boolean(payload && !sessionRevoker.isRevoked(token, payload))
    })
  }
  const canReceiveCheckoutState = (socket) => (
    !service.isFamilySpaceProtected()
    || hasSocketSession(socket, ['routioneer_family', 'expressacc_family'], service.settings.familySessionSecret, 'family')
    || hasSocketSession(socket, ['routioneer_admin', 'expressacc_admin'], service.settings.sessionSecret, 'admin')
  )

  let publishInFlight = false
  let publishQueued = false
  let publishedDay = localDate(new Date(), service.settings.timeZone).key
  const publishCheckoutState = async ({ force = false } = {}) => {
    const sockets = [...io.sockets.sockets.values()]
    let recipients = sockets.filter((socket) => {
      const allowed = canReceiveCheckoutState(socket)
      if (!allowed && socket.data.hadCheckoutAccess) socket.emit('family:locked')
      socket.data.hadCheckoutAccess = allowed
      return allowed
    })
    if (!recipients.length) return
    // A read from another screen may already have applied the midnight reset.
    const today = localDate(new Date(), service.settings.timeZone).key
    const rollover = publishedDay !== today || service.needsDailyReset()
    if (!force && !rollover) {
      if (!service.hasActiveTimedCheckout()) return
      // Older tabs expect the full board even on timer-only updates.
      const ticking = recipients.filter((socket) => socket.handshake.auth?.timerTicks === true)
      if (ticking.length) {
        const timers = service.getTimerUpdates()
        for (const socket of ticking) socket.volatile.emit('checkout:tick', timers)
        recipients = recipients.filter((socket) => socket.handshake.auth?.timerTicks !== true)
        if (!recipients.length) return
      }
    }
    const state = await service.getPublicState()
    publishedDay = today
    for (const socket of recipients) {
      if (rollover && !force) socket.emit('state:changed')
      socket.emit('checkout:update', state)
    }
  }

  const triggerPublish = (optionsArg) => {
    if (publishInFlight) {
      publishQueued = true
      return
    }
    publishInFlight = true
    publishCheckoutState(optionsArg)
      .catch((error) => console.error('Unable to publish checkout update', error))
      .finally(() => {
        publishInFlight = false
        if (publishQueued) {
          publishQueued = false
          triggerPublish({ force: true })
        }
      })
  }

  const notify = ({ publicStatusChanged = false, authChanged = false } = {}) => {
    const sockets = [...io.sockets.sockets.values()]
    for (const socket of sockets) {
      const allowed = canReceiveCheckoutState(socket)
      if (!allowed && socket.data.hadCheckoutAccess) socket.emit('family:locked')
      socket.data.hadCheckoutAccess = allowed
      if (publicStatusChanged || allowed) socket.emit('state:changed')
    }
    if (!authChanged || !service.isFamilySpaceProtected() || sockets.some((socket) => socket.data.hadCheckoutAccess)) {
      triggerPublish({ force: true })
    }
  }

  app.disable('x-powered-by')
  app.set('trust proxy', resolveTrustProxy(options.trustProxy))
  const responseHeaders = (secure) => helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        // WebKit otherwise upgrades even same-origin assets on the plain HTTP kiosk.
        upgradeInsecureRequests: secure ? [] : null,
      },
    },
  })
  const httpHeaders = responseHeaders(false)
  const httpsHeaders = responseHeaders(true)
  app.use((request, response, next) => (request.secure ? httpsHeaders : httpHeaders)(request, response, next))
  app.use('/api', createApiRouter({
    service,
    notify,
    sessionRevoker,
    recoveryLogger: options.recoveryLogger,
  }))

  const publicPath = options.publicPath || join(__dirname, 'client', 'dist')
  const landingPath = join(__dirname, 'landing')
  if (existsSync(landingPath)) app.use('/landing', express.static(landingPath))
  app.use('/assets', express.static(join(publicPath, 'assets'), {
    immutable: true,
    index: false,
    maxAge: '1y',
  }))
  app.use(express.static(publicPath, { index: false, maxAge: 0 }))
  app.get('/{*splat}', (_request, response) => {
    response.setHeader('Cache-Control', 'no-cache')
    response.sendFile(join(publicPath, 'index.html'))
  })

  io.on('connection', async (socket) => {
    socket.data.hadCheckoutAccess = canReceiveCheckoutState(socket)
    if (socket.data.hadCheckoutAccess) socket.emit('checkout:update', await service.getPublicState())
  })

  const ticker = setInterval(() => {
    triggerPublish({ force: false })
  }, 1000)
  ticker.unref()

  let closePromise
  const close = () => {
    if (!closePromise) {
      clearInterval(ticker)
      closePromise = io.close()
    }
    return closePromise
  }

  return { app, server, database, service, close }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const application = await createApplication()
  application.server.listen(port, host, () => {
    console.log(`Routioneer is ready at http://localhost:${port}`)
  })

  let shuttingDown = false
  const shutdown = async (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onTerminate)
    console.log(`Received ${signal}; shutting down Routioneer`)
    await application.close()
  }
  const onInterrupt = () => shutdown('SIGINT')
  const onTerminate = () => shutdown('SIGTERM')
  process.once('SIGINT', onInterrupt)
  process.once('SIGTERM', onTerminate)
}
