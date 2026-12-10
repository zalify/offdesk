export type TransportRoute = 'lan-p2p' | 'cloud-relay'

export type QosTier = 'control' | 'chat' | 'terminal' | 'files'

export interface RouteMetrics {
  route: TransportRoute
  /** EWMA smoothed round-trip time in ms, or null before first successful probe. */
  rttMs: number | null
  /** EWMA jitter (mean absolute RTT deviation) in ms. */
  jitterMs: number
  /** Consecutive failed probe count since last success. */
  consecutiveFailures: number
  /** Timestamp (ms) of the most recent probe attempt (success or failure). */
  lastProbeAt: number | null
  /** Timestamp (ms) of the most recent successful probe. */
  lastSuccessAt: number | null
  /** Total number of successful probe samples recorded. */
  sampleCount: number
  /** Whether the route currently meets health criteria. */
  healthy: boolean
}

export type RouteSwitchReason =
  | 'hold'
  | 'cooldown'
  | 'consecutive-failures'
  | 'rtt-spike'
  | 'lan-preferred'
  | 'relay-degraded'
  | 'relay-faster'

export interface RouteDecision {
  route: TransportRoute
  switched: boolean
  previousRoute: TransportRoute
  reason: RouteSwitchReason
  timestamp: number
}

export interface RouteSwitchEvent {
  from: TransportRoute
  to: TransportRoute
  reason: RouteSwitchReason
  timestamp: number
}

export interface SeqGap {
  from: number
  to: number
}

export interface IncomingSeqResult {
  accepted: boolean
  gap?: SeqGap
  duplicate?: boolean
  outOfOrder?: boolean
  lastSeq: number
}

export interface QosEnvelope<T = unknown> {
  id: number
  tier: QosTier
  payload: T
  enqueuedAt: number
}

export interface QosWeights {
  chat: number
  terminal: number
  files: number
}

export interface RelayFailoverOptions {
  /** Initial active route (default: 'lan-p2p'). */
  initialRoute?: TransportRoute
  /** EWMA smoothing factor for RTT in (0, 1] (default: 0.25). */
  ewmaAlpha?: number
  /** EWMA smoothing factor for jitter in (0, 1] (default: 0.25). */
  jitterAlpha?: number
  /** Consecutive probe failures required to mark a route unhealthy and fail over immediately (default: 3). */
  maxConsecutiveFailures?: number
  /** RTT threshold (ms) above which an active route is considered spiked and fails over immediately (default: 250). */
  rttSpikeThresholdMs?: number
  /** Minimum RTT advantage (ms) required for non-emergency route switches (default: 20). */
  hysteresisMs?: number
  /** Minimum interval (ms) between non-emergency route switches to prevent flapping (default: 5000). */
  minSwitchIntervalMs?: number
  /** Weighted fairness credits per cycle for data tiers (default: { chat: 4, terminal: 2, files: 1 }). */
  qosWeights?: Partial<QosWeights>
  /** Maximum consecutive non-file data dispatches before forcing a waiting 'files' frame (default: 6). */
  filesStarvationLimit?: number
  /** Deterministic clock function (default: Date.now). */
  now?: () => number
  /** Optional listener invoked whenever the active route changes. */
  onRouteChange?: (event: RouteSwitchEvent) => void
}

const DEFAULT_QOS_WEIGHTS: QosWeights = {
  chat: 4,
  terminal: 2,
  files: 1,
}

function clampAlpha(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0 || value > 1) {
    return fallback
  }
  return value
}

function otherRoute(route: TransportRoute): TransportRoute {
  return route === 'lan-p2p' ? 'cloud-relay' : 'lan-p2p'
}

export class QosPriorityQueue<T = unknown> {
  private readonly queues: Record<QosTier, QosEnvelope<T>[]> = {
    control: [],
    chat: [],
    terminal: [],
    files: [],
  }

  private readonly weights: QosWeights
  private readonly filesStarvationLimit: number
  private readonly now: () => number

  private nextId = 1
  private cycleUsed: Record<'chat' | 'terminal' | 'files', number> = {
    chat: 0,
    terminal: 0,
    files: 0,
  }
  private nonFileDispatchesSinceLastFile = 0

  constructor(
    options: {
      weights?: Partial<QosWeights>
      filesStarvationLimit?: number
      now?: () => number
    } = {},
  ) {
    this.weights = {
      chat: Math.max(1, Math.floor(options.weights?.chat ?? DEFAULT_QOS_WEIGHTS.chat)),
      terminal: Math.max(1, Math.floor(options.weights?.terminal ?? DEFAULT_QOS_WEIGHTS.terminal)),
      files: Math.max(1, Math.floor(options.weights?.files ?? DEFAULT_QOS_WEIGHTS.files)),
    }
    this.filesStarvationLimit = Math.max(
      1,
      Math.floor(options.filesStarvationLimit ?? this.weights.chat + this.weights.terminal),
    )
    this.now = options.now ?? (() => Date.now())
  }

  enqueue(tier: QosTier, payload: T): QosEnvelope<T> {
    const envelope: QosEnvelope<T> = {
      id: this.nextId++,
      tier,
      payload,
      enqueuedAt: this.now(),
    }
    this.queues[tier].push(envelope)
    return envelope
  }

  dequeueNext(): QosEnvelope<T> | undefined {
    // 1. Control frames always preempt data frames.
    if (this.queues.control.length > 0) {
      return this.queues.control.shift()
    }

    const hasChat = this.queues.chat.length > 0
    const hasTerminal = this.queues.terminal.length > 0
    const hasFiles = this.queues.files.length > 0

    if (!hasChat && !hasTerminal && !hasFiles) {
      return undefined
    }

    // 2. Anti-starvation guard: guarantee waiting file frames make progress.
    if (hasFiles && this.nonFileDispatchesSinceLastFile >= this.filesStarvationLimit) {
      this.nonFileDispatchesSinceLastFile = 0
      this.cycleUsed.files += 1
      return this.queues.files.shift()
    }

    // 3. Weighted fairness across chat > terminal > files.
    const tryPickDataTier = (): 'chat' | 'terminal' | 'files' | null => {
      if (hasChat && this.cycleUsed.chat < this.weights.chat) return 'chat'
      if (hasTerminal && this.cycleUsed.terminal < this.weights.terminal) return 'terminal'
      if (hasFiles && this.cycleUsed.files < this.weights.files) return 'files'
      return null
    }

    let chosen = tryPickDataTier()
    if (!chosen) {
      this.cycleUsed.chat = 0
      this.cycleUsed.terminal = 0
      this.cycleUsed.files = 0
      chosen = tryPickDataTier()
    }

    if (!chosen) {
      return undefined
    }

    this.cycleUsed[chosen] += 1
    if (chosen === 'files') {
      this.nonFileDispatchesSinceLastFile = 0
    } else if (hasFiles) {
      this.nonFileDispatchesSinceLastFile += 1
    }

    return this.queues[chosen].shift()
  }

  size(tier?: QosTier): number {
    if (tier) {
      return this.queues[tier].length
    }
    return (
      this.queues.control.length +
      this.queues.chat.length +
      this.queues.terminal.length +
      this.queues.files.length
    )
  }

  clear(): void {
    this.queues.control.length = 0
    this.queues.chat.length = 0
    this.queues.terminal.length = 0
    this.queues.files.length = 0
    this.cycleUsed.chat = 0
    this.cycleUsed.terminal = 0
    this.cycleUsed.files = 0
    this.nonFileDispatchesSinceLastFile = 0
  }
}

export class RelayFailoverController<T = unknown> {
  private activeRoute: TransportRoute
  private lastSwitchAt: number | null = null
  private lastSeq = 0

  private readonly ewmaAlpha: number
  private readonly jitterAlpha: number
  private readonly maxConsecutiveFailures: number
  private readonly rttSpikeThresholdMs: number
  private readonly hysteresisMs: number
  private readonly minSwitchIntervalMs: number
  private readonly now: () => number
  private readonly onRouteChange?: (event: RouteSwitchEvent) => void

  private readonly metrics: Record<TransportRoute, RouteMetrics>
  private readonly qosQueue: QosPriorityQueue<T>

  constructor(options: RelayFailoverOptions = {}) {
    this.activeRoute = options.initialRoute ?? 'lan-p2p'
    this.ewmaAlpha = clampAlpha(options.ewmaAlpha, 0.25)
    this.jitterAlpha = clampAlpha(options.jitterAlpha, 0.25)
    this.maxConsecutiveFailures = Math.max(1, Math.floor(options.maxConsecutiveFailures ?? 3))
    this.rttSpikeThresholdMs = Math.max(1, options.rttSpikeThresholdMs ?? 250)
    this.hysteresisMs = Math.max(0, options.hysteresisMs ?? 20)
    this.minSwitchIntervalMs = Math.max(0, options.minSwitchIntervalMs ?? 5000)
    this.now = options.now ?? (() => Date.now())
    this.onRouteChange = options.onRouteChange

    this.metrics = {
      'lan-p2p': this.createInitialMetrics('lan-p2p'),
      'cloud-relay': this.createInitialMetrics('cloud-relay'),
    }

    this.qosQueue = new QosPriorityQueue<T>({
      weights: options.qosWeights,
      filesStarvationLimit: options.filesStarvationLimit,
      now: this.now,
    })
  }

  private createInitialMetrics(route: TransportRoute): RouteMetrics {
    return {
      route,
      rttMs: null,
      jitterMs: 0,
      consecutiveFailures: 0,
      lastProbeAt: null,
      lastSuccessAt: null,
      sampleCount: 0,
      healthy: false,
    }
  }

  private recomputeHealth(m: RouteMetrics): void {
    m.healthy =
      m.consecutiveFailures < this.maxConsecutiveFailures &&
      m.rttMs !== null &&
      m.rttMs <= this.rttSpikeThresholdMs
  }

  getActiveRoute(): TransportRoute {
    return this.activeRoute
  }

  getLastSwitchAt(): number | null {
    return this.lastSwitchAt
  }

  getMetrics(route: TransportRoute): RouteMetrics {
    return { ...this.metrics[route] }
  }

  getAllMetrics(): Record<TransportRoute, RouteMetrics> {
    return {
      'lan-p2p': this.getMetrics('lan-p2p'),
      'cloud-relay': this.getMetrics('cloud-relay'),
    }
  }

  recordProbeSuccess(route: TransportRoute, rttMs: number, timestamp?: number): RouteDecision {
    if (!Number.isFinite(rttMs) || rttMs < 0) {
      throw new RangeError(`RTT sample must be a non-negative finite number, got: ${rttMs}`)
    }

    const ts = timestamp ?? this.now()
    const m = this.metrics[route]

    if (m.rttMs === null) {
      m.rttMs = rttMs
      m.jitterMs = 0
    } else {
      const delta = Math.abs(rttMs - m.rttMs)
      m.jitterMs = this.jitterAlpha * delta + (1 - this.jitterAlpha) * m.jitterMs
      m.rttMs = this.ewmaAlpha * rttMs + (1 - this.ewmaAlpha) * m.rttMs
    }

    m.consecutiveFailures = 0
    m.lastProbeAt = ts
    m.lastSuccessAt = ts
    m.sampleCount += 1
    this.recomputeHealth(m)

    return this.evaluateRoute(ts)
  }

  recordProbeFailure(route: TransportRoute, timestamp?: number): RouteDecision {
    const ts = timestamp ?? this.now()
    const m = this.metrics[route]

    m.consecutiveFailures += 1
    m.lastProbeAt = ts
    this.recomputeHealth(m)

    return this.evaluateRoute(ts)
  }

  evaluateRoute(timestamp?: number): RouteDecision {
    const ts = timestamp ?? this.now()
    const current = this.activeRoute
    const alternate = otherRoute(current)
    const curMetrics = this.metrics[current]
    const altMetrics = this.metrics[alternate]

    const switchTo = (next: TransportRoute, reason: RouteSwitchReason): RouteDecision => {
      const previousRoute = this.activeRoute
      this.activeRoute = next
      this.lastSwitchAt = ts
      this.onRouteChange?.({
        from: previousRoute,
        to: next,
        reason,
        timestamp: ts,
      })
      return {
        route: next,
        switched: true,
        previousRoute,
        reason,
        timestamp: ts,
      }
    }

    const hold = (reason: RouteSwitchReason = 'hold'): RouteDecision => ({
      route: current,
      switched: false,
      previousRoute: current,
      reason,
      timestamp: ts,
    })

    // 1. Immediate emergency failover on consecutive probe failures (bypasses cooldown).
    if (
      curMetrics.consecutiveFailures >= this.maxConsecutiveFailures &&
      altMetrics.consecutiveFailures < this.maxConsecutiveFailures
    ) {
      return switchTo(alternate, 'consecutive-failures')
    }

    // 2. Immediate emergency failover on RTT spike (bypasses cooldown).
    if (
      curMetrics.rttMs !== null &&
      curMetrics.rttMs > this.rttSpikeThresholdMs &&
      altMetrics.healthy &&
      altMetrics.rttMs !== null &&
      altMetrics.rttMs < curMetrics.rttMs
    ) {
      return switchTo(alternate, 'rtt-spike')
    }

    // 3. Anti-flap cooldown for non-emergency optimization/recovery switches.
    const inCooldown =
      this.lastSwitchAt !== null && ts - this.lastSwitchAt < this.minSwitchIntervalMs
    if (inCooldown) {
      return hold('cooldown')
    }

    // 4. Hysteresis-protected route selection.
    if (current === 'cloud-relay') {
      const p2p = altMetrics
      const relay = curMetrics

      if (p2p.healthy) {
        if (relay.lastProbeAt !== null && !relay.healthy) {
          return switchTo('lan-p2p', 'relay-degraded')
        }
        if (
          p2p.rttMs !== null &&
          relay.rttMs !== null &&
          relay.rttMs - p2p.rttMs >= this.hysteresisMs
        ) {
          return switchTo('lan-p2p', 'lan-preferred')
        }
      }
    } else {
      // Currently on 'lan-p2p'
      const p2p = curMetrics
      const relay = altMetrics

      if (
        relay.healthy &&
        p2p.rttMs !== null &&
        relay.rttMs !== null &&
        p2p.rttMs - relay.rttMs >= this.hysteresisMs
      ) {
        return switchTo('cloud-relay', 'relay-faster')
      }
    }

    return hold('hold')
  }

  // ── Monotonic sequence tracker for zero-loss reconnect replay ──

  recordIncomingSeq(seq: number): IncomingSeqResult {
    if (!Number.isSafeInteger(seq) || seq < 1) {
      return { accepted: false, lastSeq: this.lastSeq }
    }

    if (seq === this.lastSeq) {
      return { accepted: false, duplicate: true, lastSeq: this.lastSeq }
    }

    if (seq < this.lastSeq) {
      return { accepted: false, outOfOrder: true, lastSeq: this.lastSeq }
    }

    const expected = this.lastSeq + 1
    if (seq === expected) {
      this.lastSeq = seq
      return { accepted: true, lastSeq: this.lastSeq }
    }

    const gap: SeqGap = { from: expected, to: seq - 1 }
    this.lastSeq = seq
    return { accepted: true, gap, lastSeq: this.lastSeq }
  }

  getResumeCursor(): number {
    return this.lastSeq
  }

  resetSeq(seq = 0): void {
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new RangeError(`Sequence cursor must be a non-negative safe integer, got: ${seq}`)
    }
    this.lastSeq = seq
  }

  // ── 4-tier outbound QoS priority queue ──

  enqueue(tier: QosTier, payload: T): QosEnvelope<T> {
    return this.qosQueue.enqueue(tier, payload)
  }

  dequeueNext(): QosEnvelope<T> | undefined {
    return this.qosQueue.dequeueNext()
  }

  queueDepth(tier?: QosTier): number {
    return this.qosQueue.size(tier)
  }

  clearQueue(): void {
    this.qosQueue.clear()
  }
}
