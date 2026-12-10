import { describe, expect, it, vi } from 'vitest'
import { QosPriorityQueue, RelayFailoverController, type RouteSwitchEvent } from './relayFailover'

describe('RelayFailoverController — EWMA metrics & probe tracking', () => {
  it('computes EWMA RTT and jitter deterministically across probe samples', () => {
    let now = 1_000
    const ctrl = new RelayFailoverController({
      ewmaAlpha: 0.25,
      jitterAlpha: 0.25,
      now: () => now,
    })

    ctrl.recordProbeSuccess('lan-p2p', 20)
    let m = ctrl.getMetrics('lan-p2p')
    expect(m.rttMs).toBe(20)
    expect(m.jitterMs).toBe(0)
    expect(m.sampleCount).toBe(1)
    expect(m.healthy).toBe(true)
    expect(m.lastProbeAt).toBe(1_000)

    // Sample 2: rtt=40 -> delta = |40 - 20| = 20
    // jitter = 0.25 * 20 + 0.75 * 0 = 5
    // rtt = 0.25 * 40 + 0.75 * 20 = 25
    now = 2_000
    ctrl.recordProbeSuccess('lan-p2p', 40)
    m = ctrl.getMetrics('lan-p2p')
    expect(m.rttMs).toBeCloseTo(25, 6)
    expect(m.jitterMs).toBeCloseTo(5, 6)
    expect(m.sampleCount).toBe(2)

    // Sample 3: rtt=25 -> delta = 0
    // jitter = 0.25 * 0 + 0.75 * 5 = 3.75
    // rtt = 25
    now = 3_000
    ctrl.recordProbeSuccess('lan-p2p', 25)
    m = ctrl.getMetrics('lan-p2p')
    expect(m.rttMs).toBeCloseTo(25, 6)
    expect(m.jitterMs).toBeCloseTo(3.75, 6)

    expect(() => ctrl.recordProbeSuccess('lan-p2p', -1)).toThrow(RangeError)
    expect(() => ctrl.recordProbeSuccess('lan-p2p', Number.NaN)).toThrow(RangeError)
  })
})

describe('RelayFailoverController — failover & hysteresis anti-flap', () => {
  it('immediately fails over from lan-p2p to cloud-relay on consecutive probe failures', () => {
    let now = 10_000
    const events: RouteSwitchEvent[] = []
    const ctrl = new RelayFailoverController({
      initialRoute: 'lan-p2p',
      maxConsecutiveFailures: 3,
      minSwitchIntervalMs: 5_000,
      now: () => now,
      onRouteChange: (ev) => events.push(ev),
    })

    ctrl.recordProbeSuccess('lan-p2p', 8, now)
    ctrl.recordProbeSuccess('cloud-relay', 45, now)
    expect(ctrl.getActiveRoute()).toBe('lan-p2p')

    // 1st and 2nd failures stay on lan-p2p
    now += 500
    expect(ctrl.recordProbeFailure('lan-p2p', now).switched).toBe(false)
    now += 500
    expect(ctrl.recordProbeFailure('lan-p2p', now).switched).toBe(false)

    // 3rd consecutive failure triggers immediate failover
    now += 500
    const decision = ctrl.recordProbeFailure('lan-p2p', now)
    expect(decision.switched).toBe(true)
    expect(decision.route).toBe('cloud-relay')
    expect(decision.reason).toBe('consecutive-failures')
    expect(ctrl.getActiveRoute()).toBe('cloud-relay')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      from: 'lan-p2p',
      to: 'cloud-relay',
      reason: 'consecutive-failures',
    })
  })

  it('immediately fails over on RTT spike above rttSpikeThresholdMs', () => {
    let now = 20_000
    const ctrl = new RelayFailoverController({
      initialRoute: 'lan-p2p',
      ewmaAlpha: 1, // instant sample reflection for deterministic spike test
      rttSpikeThresholdMs: 200,
      now: () => now,
    })

    ctrl.recordProbeSuccess('lan-p2p', 12, now)
    ctrl.recordProbeSuccess('cloud-relay', 40, now)
    expect(ctrl.getActiveRoute()).toBe('lan-p2p')

    now += 1_000
    const decision = ctrl.recordProbeSuccess('lan-p2p', 320, now)
    expect(decision.switched).toBe(true)
    expect(decision.route).toBe('cloud-relay')
    expect(decision.reason).toBe('rtt-spike')
  })

  it('prevents flapping via minSwitchIntervalMs cooldown and hysteresisMs threshold', () => {
    let now = 100_000
    const ctrl = new RelayFailoverController({
      initialRoute: 'lan-p2p',
      ewmaAlpha: 1,
      maxConsecutiveFailures: 2,
      hysteresisMs: 25,
      minSwitchIntervalMs: 5_000,
      now: () => now,
    })

    ctrl.recordProbeSuccess('lan-p2p', 10, now)
    ctrl.recordProbeSuccess('cloud-relay', 50, now)

    // Fail over to cloud-relay at t = 101_000
    now = 101_000
    ctrl.recordProbeFailure('lan-p2p', now)
    const failedOver = ctrl.recordProbeFailure('lan-p2p', now)
    expect(failedOver.route).toBe('cloud-relay')

    // lan-p2p recovers quickly with great RTT, but within 5000ms cooldown -> must HOLD
    now = 103_000
    const duringCooldown = ctrl.recordProbeSuccess('lan-p2p', 10, now)
    expect(duringCooldown.switched).toBe(false)
    expect(duringCooldown.route).toBe('cloud-relay')
    expect(duringCooldown.reason).toBe('cooldown')

    // After cooldown expires, RTT advantage is only 15ms (< hysteresisMs=25) -> must HOLD
    now = 107_000
    const smallAdvantage = ctrl.recordProbeSuccess('lan-p2p', 35, now)
    expect(smallAdvantage.switched).toBe(false)
    expect(smallAdvantage.route).toBe('cloud-relay')
    expect(smallAdvantage.reason).toBe('hold')

    // Once lan-p2p beats cloud-relay by >= 25ms (50 - 20 = 30ms) -> switches back to lan-p2p
    now = 108_000
    const recovered = ctrl.recordProbeSuccess('lan-p2p', 20, now)
    expect(recovered.switched).toBe(true)
    expect(recovered.route).toBe('lan-p2p')
    expect(recovered.reason).toBe('lan-preferred')
  })

  it('switches to healthy lan-p2p when cloud-relay becomes degraded after cooldown', () => {
    let now = 50_000
    const ctrl = new RelayFailoverController({
      initialRoute: 'cloud-relay',
      maxConsecutiveFailures: 2,
      minSwitchIntervalMs: 2_000,
      now: () => now,
    })

    ctrl.recordProbeSuccess('lan-p2p', 15, now)
    ctrl.recordProbeSuccess('cloud-relay', 20, now)
    expect(ctrl.getActiveRoute()).toBe('cloud-relay')

    now += 3_000
    ctrl.recordProbeFailure('cloud-relay', now)
    const decision = ctrl.recordProbeFailure('cloud-relay', now)
    expect(decision.switched).toBe(true)
    expect(decision.route).toBe('lan-p2p')
    expect(decision.reason).toBe('consecutive-failures')
  })
})

describe('RelayFailoverController — monotonic lastSeq tracker', () => {
  it('accepts in-order sequences, detects gaps, and deduplicates stale/duplicate frames', () => {
    const ctrl = new RelayFailoverController()

    expect(ctrl.getResumeCursor()).toBe(0)

    expect(ctrl.recordIncomingSeq(1)).toEqual({ accepted: true, lastSeq: 1 })
    expect(ctrl.recordIncomingSeq(2)).toEqual({ accepted: true, lastSeq: 2 })
    expect(ctrl.recordIncomingSeq(3)).toEqual({ accepted: true, lastSeq: 3 })
    expect(ctrl.getResumeCursor()).toBe(3)

    // Duplicate of lastSeq
    expect(ctrl.recordIncomingSeq(3)).toEqual({
      accepted: false,
      duplicate: true,
      lastSeq: 3,
    })

    // Out-of-order stale frame
    expect(ctrl.recordIncomingSeq(1)).toEqual({
      accepted: false,
      outOfOrder: true,
      lastSeq: 3,
    })

    // Gap: 4, 5, 6 missing -> arrives 7
    expect(ctrl.recordIncomingSeq(7)).toEqual({
      accepted: true,
      gap: { from: 4, to: 6 },
      lastSeq: 7,
    })
    expect(ctrl.getResumeCursor()).toBe(7)

    // Invalid sequence numbers
    expect(ctrl.recordIncomingSeq(0)).toEqual({ accepted: false, lastSeq: 7 })
    expect(ctrl.recordIncomingSeq(-5)).toEqual({ accepted: false, lastSeq: 7 })
    expect(ctrl.recordIncomingSeq(8.5)).toEqual({ accepted: false, lastSeq: 7 })
  })
})

describe('4-tier QoS priority queue (control > chat > terminal > files)', () => {
  it('always dequeues control first and applies weighted fairness across chat, terminal, and files', () => {
    const ctrl = new RelayFailoverController<string>({
      qosWeights: { chat: 4, terminal: 2, files: 1 },
      filesStarvationLimit: 6,
    })

    for (let i = 1; i <= 3; i++) ctrl.enqueue('files', `file-${i}`)
    for (let i = 1; i <= 4; i++) ctrl.enqueue('terminal', `term-${i}`)
    for (let i = 1; i <= 6; i++) ctrl.enqueue('chat', `chat-${i}`)
    ctrl.enqueue('control', 'ctrl-1')
    ctrl.enqueue('control', 'ctrl-2')

    const drained: string[] = []
    while (ctrl.queueDepth() > 0) {
      const next = ctrl.dequeueNext()
      if (next) drained.push(next.payload)
    }

    // First 2 must be control
    expect(drained.slice(0, 2)).toEqual(['ctrl-1', 'ctrl-2'])
    // Next cycle (4 chat, 2 terminal, 1 file)
    expect(drained.slice(2, 9)).toEqual([
      'chat-1',
      'chat-2',
      'chat-3',
      'chat-4',
      'term-1',
      'term-2',
      'file-1',
    ])
    // Remaining items drain respecting priority and fairness
    expect(drained.slice(9)).toEqual([
      'chat-5',
      'chat-6',
      'term-3',
      'term-4',
      'file-2',
      'file-3',
    ])
  })

  it('prevents starvation of files even under continuous chat arrival', () => {
    const now = vi.fn(() => 1_000)
    const queue = new QosPriorityQueue<string>({
      weights: { chat: 3, terminal: 2, files: 1 },
      filesStarvationLimit: 3,
      now,
    })

    queue.enqueue('files', 'chunk-1')
    const tiers: string[] = []

    for (let i = 1; i <= 6; i++) {
      queue.enqueue('chat', `msg-${i}`)
      const item = queue.dequeueNext()
      if (item) tiers.push(item.tier)
    }

    // Even with chat arriving every step, files must be served within 4 dequeues
    expect(tiers).toContain('files')
    expect(tiers.indexOf('files')).toBeLessThanOrEqual(3)
  })

  it('preempts mid-cycle immediately when a new control frame arrives', () => {
    const ctrl = new RelayFailoverController<string>()
    ctrl.enqueue('chat', 'c1')
    ctrl.enqueue('chat', 'c2')
    ctrl.enqueue('terminal', 't1')

    expect(ctrl.dequeueNext()?.payload).toBe('c1')

    // Urgent control frame arrives mid-cycle
    ctrl.enqueue('control', 'ping-ack')
    expect(ctrl.dequeueNext()?.payload).toBe('ping-ack')
    expect(ctrl.dequeueNext()?.payload).toBe('c2')
    expect(ctrl.dequeueNext()?.payload).toBe('t1')
    expect(ctrl.dequeueNext()).toBeUndefined()
  })
})
