//! Ported from screen-relay 0.1.2 (github.com/vercel-labs/screen-relay, `src/engine/core/flow.hpp`),
//! licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
//! Changed here: C++ to Rust, names in Rust's snake case, the unsigned sums that may wrap in C++ written
//! with `wrapping_add` and `wrapping_sub` so they wrap the same way, `Pressure` ordered for its `>=`, and
//! on the transport-less path (`bitrate_without_transport` / `paused_without_transport` /
//! `window_without_transport`), added wire-only RTT tracking, timestamped encoder-drop demand
//! (`encoder_dropped(now)`), wire-clean fast ramp (+25%/250 ms; post-congestion recovery clamped strictly
//! to `proven_bitrate` with +60%/250 ms below half), backlogged inter-ACK wire delivery rate estimation
//! (`acked_delivery_bps`), and bounded pause/window + in-flight byte pacing so thin links and squeezes
//! settle under capacity without multi-second backlog. The TCP-statistics path is as it was. The tests
//! below hold every case.

use std::collections::VecDeque;

/// C++'s `std::clamp`: the low bound wins below it, the high bound above it.
fn clamp_u64(value: u64, low: u64, high: u64) -> u64 {
    if value < low {
        low
    } else if high < value {
        high
    } else {
        value
    }
}

fn clamp_f64(value: f64, low: f64, high: f64) -> f64 {
    if value < low {
        low
    } else if high < value {
        high
    } else {
        value
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Pressure {
    Clear,
    Building,
    Congested,
    Paused,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TransportSample {
    pub min_rtt_us: u64,
    pub rtt_us: u64,
    pub delivery_rate_bps: u64,
    pub notsent_bytes: u64,
    pub bytes_acked: u64,
    pub application_queued_bytes: u64,
    pub snd_cwnd: u32,
    pub total_retrans: u32,
    pub app_limited: bool,
}

#[derive(Clone, Copy, Debug)]
struct DeliverySample {
    time_us: u64,
    rate_bps: u64,
}

#[derive(Clone, Copy, Debug)]
struct ExtremeSample {
    time_us: u64,
    value: u64,
}

/// Sliding-window extreme of timestamped values: keep a span, read the smallest (or largest) value over any shorter trailing window.
#[derive(Clone, Debug)]
struct WindowExtreme {
    samples: VecDeque<ExtremeSample>,
    smallest: bool,
    forgotten_us: u64,
}

impl WindowExtreme {
    fn smallest() -> Self {
        WindowExtreme { samples: VecDeque::new(), smallest: true, forgotten_us: 0 }
    }

    fn largest() -> Self {
        WindowExtreme { samples: VecDeque::new(), smallest: false, forgotten_us: 0 }
    }

    fn push(&mut self, now: u64, value: u64, span_us: u64) {
        while self.samples.front().is_some_and(|s| now - now.min(s.time_us) >= span_us) {
            self.samples.pop_front();
        }
        while self.samples.back().is_some_and(|s| if self.smallest { s.value >= value } else { s.value <= value }) {
            self.samples.pop_back();
        }
        self.samples.push_back(ExtremeSample { time_us: now, value });
    }

    fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    fn overall(&self, none: u64) -> u64 {
        self.samples.front().map_or(none, |s| s.value)
    }

    /// Makes later reads over a window ignore anything older than `window_us` before `now`, even if a longer window is read later.
    fn forget(&mut self, now: u64, window_us: u64) {
        self.forgotten_us = self.forgotten_us.max(now - now.min(window_us));
    }

    fn over(&self, now: u64, window_us: u64, none: u64, floor_us: u64) -> u64 {
        for sample in &self.samples {
            if sample.time_us > self.forgotten_us.max(floor_us) && now - now.min(sample.time_us) < window_us {
                return sample.value;
            }
        }
        none
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub sequence: u32,
    pub bytes: usize,
    pub captured_us: u64,
    pub sent: bool,
    pub sent_us: u64,
}

/// One video stream's flow control: the window of frames sent and not acked, the pause, the bitrate the
/// acks and the viewer's wait move, and the timeout. All times are server steady-clock microseconds; the
/// service thread owns this state.
#[derive(Clone, Debug)]
pub struct FlowControl {
    depth: WindowExtreme,
    network: WindowExtreme,
    peak: WindowExtreme,
    held: WindowExtreme,
    /// Age of the oldest unacknowledged frame, sampled on service ticks; lets a stall be seen while no acknowledgements arrive.
    waiting: WindowExtreme,
    /// Wire-only send-to-ack round trip (excluding encoder time and reported viewer wait) for clean-link fast ramp.
    min_wire_rtt: WindowExtreme,
    peak_wire_rtt: WindowExtreme,
    wire_rtt_us: f64,
    pub transport: TransportSample,
    pub transport_available: bool,
    pub delivery_rate_bps: u64,
    last_transport_update_us: u64,
    delivery_samples: VecDeque<DeliverySample>,
    pub min_bitrate: u64,
    pub initial_bitrate: u64,
    pub max_bitrate: u64,
    pub frames: VecDeque<Frame>,
    pub bytes: usize,
    /// Largest frame this generation; capture pauses while the byte budget left could not hold one, since enqueue rejects a frame that does not fit and the server then closes the stream.
    pub largest_frame: usize,
    pub last_encoded: u32,
    pub acknowledged: u64,
    pub encoded: u64,
    pub last_progress_us: u64,
    pub target_bitrate: u64,
    /// Smoothed send-to-acknowledgement time; reported by /metrics only.
    pub ack_rtt_us: f64,
    pub window: u32,
    sample_start_us: u64,
    sample_bytes: u64,
    sample_acks: u64,
    previous_sent_us: u64,
    /// Demand sample for upward probing: unlike the goodput sample, survives frame gaps caused by encoder low-latency drops.
    probe_start_us: u64,
    probe_bytes: u64,
    probe_acks: u64,
    probe_drops: u64,
    encoder_drop_times: VecDeque<u64>,
    saw_congestion: bool,
    clean_probes: u32,
    /// Highest bitrate this link actually carried on a clean wire; post-squeeze fast recovery clamps to this rate.
    proven_bitrate: u64,
    /// Backlogged inter-ACK wire delivery rate estimator (drop-immune, RTT-independent) for thin links and squeezes.
    last_ack_us: u64,
    delivery_span_start_us: u64,
    delivery_span_first_sent_us: u64,
    delivery_span_bytes: u64,
    delivery_span_frames: u32,
    delivery_span_stretched: u32,
    delivery_span_slow_acks: u32,
    delivery_span_drops: u64,
    delivery_span_flow_limited: bool,
    acked_delivery_bps: f64,
    last_delivery_update_us: u64,
    last_frame_overload: bool,
    last_decrease_us: u64,
    last_increase_us: u64,
    /// Rate measured over the last busy sample; reported by /metrics, and caps a cut.
    pub goodput_bps: f64,
    pub frame_rate: u32,
}

impl Default for FlowControl {
    fn default() -> Self {
        FlowControl {
            depth: WindowExtreme::smallest(),
            network: WindowExtreme::smallest(),
            peak: WindowExtreme::largest(),
            held: WindowExtreme::largest(),
            waiting: WindowExtreme::smallest(),
            min_wire_rtt: WindowExtreme::smallest(),
            peak_wire_rtt: WindowExtreme::largest(),
            wire_rtt_us: 0.0,
            transport: TransportSample::default(),
            transport_available: false,
            delivery_rate_bps: 0,
            last_transport_update_us: 0,
            delivery_samples: VecDeque::new(),
            min_bitrate: 1_000_000,
            initial_bitrate: 8_000_000,
            max_bitrate: 40_000_000,
            frames: VecDeque::new(),
            bytes: 0,
            largest_frame: 0,
            last_encoded: 0,
            acknowledged: 0,
            encoded: 0,
            last_progress_us: 0,
            target_bitrate: 8_000_000,
            ack_rtt_us: 0.0,
            window: 1,
            sample_start_us: 0,
            sample_bytes: 0,
            sample_acks: 0,
            previous_sent_us: 0,
            probe_start_us: 0,
            probe_bytes: 0,
            probe_acks: 0,
            probe_drops: 0,
            encoder_drop_times: VecDeque::new(),
            saw_congestion: false,
            clean_probes: 0,
            proven_bitrate: 0,
            last_ack_us: 0,
            delivery_span_start_us: 0,
            delivery_span_first_sent_us: 0,
            delivery_span_bytes: 0,
            delivery_span_frames: 0,
            delivery_span_stretched: 0,
            delivery_span_slow_acks: 0,
            delivery_span_drops: 0,
            delivery_span_flow_limited: false,
            acked_delivery_bps: 0.0,
            last_delivery_update_us: 0,
            last_frame_overload: false,
            last_decrease_us: 0,
            last_increase_us: 0,
            goodput_bps: 0.0,
            frame_rate: 60,
        }
    }
}

impl FlowControl {
    pub const MAX_BYTES: usize = 8 * 1024 * 1024;
    pub const PAUSE_AGE_US: u64 = 250_000;
    pub const TIMEOUT_US: u64 = 3_000_000;
    pub const MAX_FRAMES: usize = (Self::TIMEOUT_US * 120 / 1_000_000) as usize;
    pub const BASE_WINDOW_US: u64 = 10_000_000;
    pub const VIEWER_HOLD_LIMIT_US: u64 = 100_000;
    pub const DELIVERY_WINDOW_US: u64 = 1_000_000;
    pub const BITRATE_SMOOTHING_US: u64 = 500_000;
    pub const SAMPLE_INTERVAL_US: u64 = 10_000;
    pub const IDLE_SAMPLE_INTERVAL_US: u64 = 100_000;
    pub const FAST_PROBE_INTERVAL_US: u64 = 250_000;
    pub const FAST_PROBE_MAX_WIRE_QUEUE_US: u64 = 15_000;
    pub const FAST_PROBE_MAX_WIRE_SPREAD_US: u64 = 25_000;
    pub const FAST_PROBE_SPREAD_WINDOW_US: u64 = 1_000_000;
    pub const FAST_PROBE_DEEP_RECOVERY_COOLDOWN_US: u64 = 1_000_000;

    /// Applies the configured bitrate limits and starts at the configured initial rate.
    pub fn configure(&mut self, minimum: u64, initial: u64, maximum: u64, fps: u32) {
        self.min_bitrate = minimum;
        self.initial_bitrate = initial;
        self.max_bitrate = maximum;
        self.target_bitrate = initial;
        self.frame_rate = fps.max(1);
    }

    /// Restores the idle transport state while keeping the configured bitrate limits.
    pub fn reset(&mut self) {
        let (minimum, initial, maximum, fps) = (self.min_bitrate, self.initial_bitrate, self.max_bitrate, self.frame_rate);
        *self = FlowControl::default();
        self.configure(minimum, initial, maximum, fps);
    }

    /// Resets per-generation sequence/queue state while preserving congestion memory (`saw_congestion`,
    /// `proven_bitrate`, and `last_decrease_us` cooldown) across encoder resizes.
    pub fn reset_generation(&mut self) {
        let (rate, prev_congestion, prev_proven, prev_decrease) =
            (self.target_bitrate, self.saw_congestion, self.proven_bitrate, self.last_decrease_us);
        self.reset();
        self.target_bitrate = rate;
        self.saw_congestion = prev_congestion;
        self.proven_bitrate = prev_proven;
        self.last_decrease_us = prev_decrease;
    }

    /// Reads the viewer wait from an acknowledgement payload: 4 bytes of big-endian microseconds, or zero when absent or malformed.
    pub fn ack_wait_us(payload: &[u8]) -> u64 {
        match payload {
            [a, b, c, d] => (u64::from(*a) << 24) | (u64::from(*b) << 16) | (u64::from(*c) << 8) | u64::from(*d),
            _ => 0,
        }
    }

    pub fn oldest_age(&self, now: u64) -> u64 {
        self.frames.front().map_or(0, |f| now - now.min(f.captured_us))
    }

    pub fn frame_interval_us(&self) -> u64 {
        (1_000_000 + u64::from(self.frame_rate) - 1) / u64::from(self.frame_rate)
    }

    pub fn service_deadline_us(&self, now: u64, pending: u64) -> u64 {
        let next = now + if self.frames.is_empty() { Self::IDLE_SAMPLE_INTERVAL_US } else { Self::SAMPLE_INTERVAL_US };
        if pending != 0 {
            pending.min(next)
        } else {
            next
        }
    }

    /// Capture-to-acknowledgement time of an uncongested frame: the network base plus the viewer's wait, so a hold the viewer adds is not read as queue; zero when unmeasured. A queue that stands for the whole window becomes the new base because nothing drains it; the pause and the 3 s timeout bound that.
    pub fn base_depth_us(&self) -> u64 {
        self.network_base_depth_us() + self.viewer_wait_us()
    }

    /// Largest capture-to-acknowledgement time over the last 10 s; sizes the frame window.
    pub fn peak_depth_us(&self) -> u64 {
        self.peak.overall(0)
    }

    /// Smallest network depth (capture-to-acknowledgement minus viewer wait) over the last 10 s; zero when unmeasured.
    pub fn network_base_depth_us(&self) -> u64 {
        self.network.overall(0)
    }

    /// Span over which the smallest queueing delay is taken: one base round trip, at least two frame intervals.
    pub fn standing_window_us(&self) -> u64 {
        self.base_depth_us().max(2 * self.frame_interval_us())
    }

    /// Standing queue at which capture stops: the base plus two frame intervals (capped so a slow initial keyframe or
    /// standing backlog cannot inflate the allowed queue past 250 ms at high fps), or 250 ms before any acknowledgement.
    pub fn pause_queue_us(&self) -> u64 {
        if self.depth.is_empty() {
            Self::PAUSE_AGE_US
        } else {
            (self.base_depth_us() + 2 * self.frame_interval_us()).min(Self::PAUSE_AGE_US.max(2 * self.frame_interval_us() + 100_000))
        }
    }

    /// Oldest-frame age at which capture pauses, as /metrics reports it. Caps the base contribution so a poisoned
    /// base depth on a slow link cannot let seconds of backlog accumulate before pausing.
    pub fn admission_age_us(&self) -> u64 {
        if self.transport_available {
            self.transport_age_limit_us()
        } else {
            self.base_depth_us().min(500_000) + self.pause_queue_us()
        }
    }

    /// Longest wait a viewer reported for a frame in the last 10 s, up to the 100 ms a viewer may hold one. A longer wait is a viewer falling behind and must not widen the limits.
    pub fn viewer_wait_us(&self) -> u64 {
        Self::VIEWER_HOLD_LIMIT_US.min(self.held.overall(0))
    }

    /// Oldest-frame age at which capture stops with TCP statistics: twice the minimum round trip plus two frame intervals plus the viewer's wait, capped at 3 s, or 250 ms before a round trip is known.
    pub fn transport_age_limit_us(&self) -> u64 {
        if self.transport.min_rtt_us == 0 {
            return Self::PAUSE_AGE_US;
        }
        Self::TIMEOUT_US.min(2 * self.transport.min_rtt_us.min(Self::TIMEOUT_US) + 2 * self.frame_interval_us() + self.viewer_wait_us())
    }

    /// Queueing delay present for the whole recent window: the smallest oldest-frame age or acknowledgement time in it, above the given base.
    fn standing_above(&self, now: u64, acknowledged_depths: &WindowExtreme, base: u64) -> u64 {
        if self.frames.is_empty() {
            return 0;
        }
        let window = self.standing_window_us();
        let lowest = self
            .oldest_age(now)
            .min(acknowledged_depths.over(now, window, u64::MAX, 0))
            .min(self.waiting.over(now, window, u64::MAX, acknowledged_depths.forgotten_us));
        if lowest > base {
            lowest - base
        } else {
            0
        }
    }

    /// The total standing queue, viewer wait included.
    pub fn standing_queue_us(&self, now: u64) -> u64 {
        self.standing_above(now, &self.depth, self.base_depth_us())
    }

    /// The part of the standing queue that is in the network, with the time frames wait inside the viewer taken out.
    pub fn standing_network_queue_us(&self, now: u64) -> u64 {
        self.standing_above(now, &self.network, self.network_base_depth_us())
    }

    /// Classifies a standing queue against the pause limit: clear below a quarter of it, building below half, congested below the limit, paused at it.
    pub fn level_of(&self, queue: u64) -> Pressure {
        let limit = self.pause_queue_us();
        if queue >= limit {
            return Pressure::Paused;
        }
        if queue >= limit / 2 {
            return Pressure::Congested;
        }
        if queue >= limit / 4 {
            Pressure::Building
        } else {
            Pressure::Clear
        }
    }

    /// Bitrate decisions without TCP statistics: the standing network queue against the same limit as the pause.
    pub fn network_pressure(&self, now: u64) -> Pressure {
        self.level_of(self.standing_network_queue_us(now))
    }

    pub fn frame_limit(&self) -> u32 {
        let count = (Self::TIMEOUT_US * u64::from(self.frame_rate) + 999_999) / 1_000_000;
        clamp_u64(count, 2, Self::MAX_FRAMES as u64) as u32
    }

    pub fn notsent_lowat(&self) -> u64 {
        let denominator = u64::from(self.frame_rate) * 4;
        (16 * 1024u64).max((self.target_bitrate + denominator - 1) / denominator)
    }

    pub fn sender_queue_us(&self) -> u64 {
        let mut queued = self.transport.notsent_bytes as f64 + self.transport.application_queued_bytes as f64;
        for frame in self.frames.iter().filter(|f| !f.sent) {
            queued += frame.bytes as f64;
        }
        let rate = if self.delivery_rate_bps != 0 { self.delivery_rate_bps } else { self.target_bitrate.max(1) };
        (queued * 8_000_000.0 / rate as f64).ceil() as u64
    }

    pub fn headroom_bitrate(target: u64, maximum: u64, elapsed_us: u64, queued_us: u64, interval_us: u64, oldest_us: u64, age_limit_us: u64) -> u64 {
        if queued_us >= (interval_us + 1) / 2 || oldest_us >= age_limit_us {
            return target;
        }
        (maximum as f64).min(target as f64 * 1.25f64.powf(elapsed_us as f64 / 1_000_000.0)).round() as u64
    }

    pub fn frame_bitrate(&self) -> u64 {
        if !self.transport_available {
            return self.target_bitrate;
        }
        let interval = self.frame_interval_us();
        let queued = clamp_u64(self.sender_queue_us(), interval, 3 * interval);
        (self.target_bitrate as f64 * (1.0 - 0.75 * (queued - interval) as f64 / (2 * interval) as f64)) as u64
    }

    fn paused_with_transport(&self, now: u64) -> bool {
        self.oldest_age(now) >= self.transport_age_limit_us() || self.frames.len() >= self.window as usize || self.sender_queue_us() >= 3 * self.frame_interval_us()
    }

    fn paused_without_transport(&self, now: u64) -> bool {
        if self.level_of(self.standing_queue_us(now)) == Pressure::Paused {
            return true;
        }
        if !self.frames.is_empty() && self.oldest_age(now) >= self.admission_age_us() {
            return true;
        }
        if !self.frames.is_empty() && self.acked_delivery_bps > 0.0 {
            let state = self.network_pressure(now);
            let over_link = self.acked_delivery_bps < self.target_bitrate as f64 * 0.80;
            if state >= Pressure::Building || (over_link && self.wire_queue_us() >= 50_000) {
                let wire_rate = (self.min_bitrate as f64 * 0.5).max(self.acked_delivery_bps);
                let queued_wire_us = (self.bytes as f64 * 8_000_000.0 / wire_rate) as u64;
                let budget_us = if state >= Pressure::Congested || (over_link && self.wire_queue_us() >= 50_000) || self.wire_queue_us() >= 100_000 {
                    self.pause_queue_us().min(150_000)
                } else {
                    self.admission_age_us()
                };
                if queued_wire_us >= budget_us {
                    return true;
                }
            }
        }
        false
    }

    pub fn paused(&self, now: u64) -> bool {
        self.bytes + self.largest_frame > Self::MAX_BYTES || if self.transport_available { self.paused_with_transport(now) } else { self.paused_without_transport(now) }
    }

    pub fn timed_out(&self, now: u64) -> bool {
        !self.frames.is_empty() && (now - now.min(self.last_progress_us) >= Self::TIMEOUT_US || self.oldest_age(now) >= Self::TIMEOUT_US)
    }

    pub fn enqueue(&mut self, seq: u32, size: usize, captured: u64, now: u64) -> bool {
        if seq == 0
            || seq != self.last_encoded.wrapping_add(1)
            || self.frames.len() >= self.frame_limit() as usize
            || size == 0
            || size > Self::MAX_BYTES
            || size > Self::MAX_BYTES - self.bytes
        {
            return false;
        }
        if self.frames.is_empty() {
            self.last_progress_us = now;
        }
        self.frames.push_back(Frame { sequence: seq, bytes: size, captured_us: captured, sent: false, sent_us: 0 });
        self.bytes += size;
        self.largest_frame = self.largest_frame.max(size);
        self.last_encoded = seq;
        self.encoded += 1;
        true
    }

    pub fn sent(&mut self, seq: u32, now: u64) -> bool {
        for frame in self.frames.iter_mut() {
            if frame.sent {
                continue;
            }
            if frame.sequence != seq {
                return false;
            }
            frame.sent = true;
            frame.sent_us = now;
            return true;
        }
        false
    }

    /// Credits the oldest frame. The viewer's wait is untrusted: one longer than the frame's whole capture-to-acknowledgement time counts as zero.
    pub fn ack(&mut self, seq: u32, now: u64, viewer_wait_us: u64) -> bool {
        let frame = match self.frames.front() {
            Some(f) if f.sent && f.sequence == seq => *f,
            _ => return false,
        };
        let raw_rtt = now - now.min(frame.sent_us);
        let rtt = raw_rtt as f64;
        self.ack_rtt_us = if self.acknowledged != 0 { self.ack_rtt_us * 0.875 + rtt * 0.125 } else { rtt };
        let wire_wait = if viewer_wait_us <= raw_rtt { viewer_wait_us } else { 0 };
        let wire_rtt = raw_rtt - wire_wait;
        // Asymmetric smoothing: drains swiftly when a FIFO queue clears (snapping only when wire_rtt_us actually
        // recovered from >= 100 ms elevated queueing back within 25 ms of min_wire_rtt with <= 1 frame left, so
        // permanent thin links keep pacing), rises at 0.25 so bursts register.
        let base_wire = self.min_wire_rtt.overall(wire_rtt);
        let excess_wire_us = wire_rtt.saturating_sub(base_wire);
        let busy_bytes = self.bytes as u64 >= (self.target_bitrate / 80).min(65_536);
        let flow_limited_before_pop = !self.transport_available
            && busy_bytes
            && (self.bytes + self.largest_frame > Self::MAX_BYTES
                || self.paused_without_transport(now)
                || (self.acknowledged < 4 && self.frames.len() >= self.window as usize));
        self.wire_rtt_us = if self.acknowledged == 0 {
            wire_rtt as f64
        } else if wire_rtt <= base_wire + Self::FAST_PROBE_MAX_WIRE_SPREAD_US
            && self.frames.len() <= 1
            && self.wire_rtt_us >= base_wire as f64 + 100_000.0
        {
            self.acked_delivery_bps = 0.0;
            self.last_frame_overload = false;
            wire_rtt as f64
        } else if (wire_rtt as f64) < self.wire_rtt_us {
            self.wire_rtt_us * 0.25 + wire_rtt as f64 * 0.75
        } else {
            self.wire_rtt_us * 0.75 + wire_rtt as f64 * 0.25
        };
        self.min_wire_rtt.push(now, wire_rtt, Self::BASE_WINDOW_US);
        // A large initial IDR keyframe (>= 128 KB) serializes far longer than P-frames even on 100M fiber;
        // omit it from peak_wire_rtt so it does not poison wire_spread_us for the entire first second.
        if self.acknowledged > 0 || frame.bytes < 131_072 {
            self.peak_wire_rtt.push(now, wire_rtt, Self::FAST_PROBE_SPREAD_WINDOW_US);
        }
        self.record_depth(frame.captured_us, now, viewer_wait_us);
        // Sample continuous demand only: idle gaps and tiny updates are not capacity evidence.
        if !self.transport_available {
            let gap = self.previous_sent_us != 0 && frame.sent_us.wrapping_sub(self.previous_sent_us) > 3 * self.frame_interval_us();
            if self.previous_sent_us != 0 {
                while self.encoder_drop_times.front().is_some_and(|&t| t <= self.previous_sent_us) {
                    self.encoder_drop_times.pop_front();
                }
            }
            let mut drops_in_interval = 0u64;
            let mut first_drop_in_interval = 0u64;
            for &t in &self.encoder_drop_times {
                if (self.previous_sent_us == 0 || t > self.previous_sent_us) && t <= frame.sent_us {
                    if drops_in_interval == 0 {
                        first_drop_in_interval = t;
                    }
                    drops_in_interval += 1;
                }
            }

            // Backlogged inter-ACK wire delivery rate: only sampled when the sender was flow-limited or
            // actively demanding bitrate (>= 50% of target or encoder-dropped) AND the wire genuinely
            // bottlenecked (flow-limited or multiple stretched ACKs with real queue excess), preventing
            // app-limited relayed streams or single RTT jitter steps from cutting bitrate.
            if self.last_ack_us != 0 && frame.sent_us <= self.last_ack_us && now >= self.last_ack_us {
                if self.delivery_span_start_us == 0 {
                    self.delivery_span_start_us = self.last_ack_us;
                    self.delivery_span_first_sent_us = if self.previous_sent_us != 0 { self.previous_sent_us } else { frame.sent_us };
                    self.delivery_span_bytes = 0;
                    self.delivery_span_frames = 0;
                    self.delivery_span_stretched = 0;
                    self.delivery_span_slow_acks = 0;
                    self.delivery_span_drops = 0;
                    self.delivery_span_flow_limited = false;
                }
                let ack_delta = now - self.last_ack_us;
                let send_delta = if self.previous_sent_us != 0 && frame.sent_us >= self.previous_sent_us {
                    frame.sent_us - self.previous_sent_us
                } else {
                    0
                };
                if ack_delta > send_delta + 2_000 {
                    self.delivery_span_stretched += 1;
                }
                if ack_delta >= (self.frame_interval_us() * 3 / 2).max(15_000) {
                    self.delivery_span_slow_acks += 1;
                }
                self.delivery_span_bytes += frame.bytes as u64;
                self.delivery_span_frames += 1;
                self.delivery_span_drops += drops_in_interval;
                if flow_limited_before_pop {
                    self.delivery_span_flow_limited = true;
                }
                let ack_span = now - now.min(self.delivery_span_start_us);
                let send_span = frame.sent_us.saturating_sub(self.delivery_span_first_sent_us);
                // Gate single-frame backlogged sampling strictly on flow-limited <=2-frame queues so a short
                // hiccup on a healthy multi-frame stream never collapses bitrate (M3).
                let single_heavy_backlogged = self.delivery_span_flow_limited
                    && self.frames.len() <= 2
                    && self.delivery_span_frames == 1
                    && self.delivery_span_bytes >= 65_536
                    && ack_span >= 200_000
                    && ack_span >= send_span + 150_000
                    && (excess_wire_us >= 150_000 || ack_span >= send_span + 250_000);
                if ack_span >= 200_000 && (self.delivery_span_frames >= 2 || single_heavy_backlogged) {
                    let send_rate = if send_span > 0 {
                        self.delivery_span_bytes as f64 * 8_000_000.0 / send_span as f64
                    } else {
                        self.target_bitrate as f64
                    };
                    let sender_demanding =
                        self.delivery_span_flow_limited || self.delivery_span_drops > 0 || send_rate >= self.target_bitrate as f64 * 0.5;
                    // When flow-limited, require >=2 slow-draining ACKs (>= max(frame_interval, 10 ms)) so a single
                    // transient stall followed by a fast wire burst does not poison capacity (S2), while a steadily
                    // window-paced thin link still samples. When not flow-limited nor dropped, require stronger stretch (S6).
                    let wire_bottlenecked = single_heavy_backlogged
                        || (self.delivery_span_flow_limited && self.delivery_span_slow_acks >= 2)
                        || (self.delivery_span_drops > 0
                            && self.delivery_span_stretched >= 2
                            && ((excess_wire_us >= 50_000 && ack_span >= send_span + 30_000) || ack_span >= send_span + 100_000))
                        || (self.delivery_span_stretched >= 3 && excess_wire_us >= 100_000 && ack_span >= send_span + 100_000);
                    if sender_demanding && wire_bottlenecked {
                        let rate = self.delivery_span_bytes as f64 * 8_000_000.0 / ack_span as f64;
                        if self.acked_delivery_bps == 0.0 || rate < self.acked_delivery_bps {
                            self.acked_delivery_bps = if self.acked_delivery_bps == 0.0 { rate } else { self.acked_delivery_bps * 0.5 + rate * 0.5 };
                        } else {
                            self.acked_delivery_bps = self.acked_delivery_bps * 0.75 + rate * 0.25;
                        }
                        self.last_delivery_update_us = now;
                    }
                    if ack_span >= 500_000 {
                        self.delivery_span_start_us = 0;
                        self.delivery_span_first_sent_us = 0;
                        self.delivery_span_bytes = 0;
                        self.delivery_span_frames = 0;
                        self.delivery_span_stretched = 0;
                        self.delivery_span_slow_acks = 0;
                        self.delivery_span_drops = 0;
                        self.delivery_span_flow_limited = false;
                    }
                }
            } else {
                self.delivery_span_start_us = 0;
                self.delivery_span_first_sent_us = 0;
                self.delivery_span_bytes = 0;
                self.delivery_span_frames = 0;
                self.delivery_span_stretched = 0;
                self.delivery_span_slow_acks = 0;
                self.delivery_span_drops = 0;
                self.delivery_span_flow_limited = false;
                // Single-frame serialization fallback: divide by excess above propagation floor (`excess_wire_us`)
                // only after the first ACK (`acknowledged >= 1`) so high-RTT fast links never look thin.
                let min_excess_us = if self.saw_congestion { 250_000 } else { 400_000 };
                if self.acknowledged >= 1 && excess_wire_us >= min_excess_us && frame.bytes >= 65_536 {
                    let bound = frame.bytes as f64 * 8_000_000.0 / excess_wire_us as f64;
                    if bound < self.target_bitrate as f64 * 0.75 {
                        self.acked_delivery_bps = if self.acked_delivery_bps == 0.0 {
                            bound
                        } else {
                            (self.acked_delivery_bps * 0.5 + bound * 0.5).min(bound)
                        };
                        self.last_delivery_update_us = now;
                        self.last_frame_overload = true;
                    }
                }
            }
            self.last_ack_us = now;

            let drop_in_gap = self.previous_sent_us != 0 && drops_in_interval > 0;
            if gap {
                self.sample_start_us = 0;
                self.sample_bytes = 0;
                self.sample_acks = 0;
                if !drop_in_gap {
                    self.probe_start_us = 0;
                    self.probe_bytes = 0;
                    self.probe_acks = 0;
                    self.probe_drops = 0;
                }
            }
            if self.sample_start_us == 0 {
                self.sample_start_us = frame.sent_us;
            }
            if self.probe_start_us == 0 {
                let floor_us = self.last_increase_us.max(self.last_decrease_us);
                self.probe_start_us = if drops_in_interval > 0 {
                    frame.sent_us.min(first_drop_in_interval.max(floor_us))
                } else if self.previous_sent_us != 0 && !gap {
                    frame.sent_us.min(self.previous_sent_us.max(floor_us))
                } else {
                    frame.sent_us
                };
            }
            self.previous_sent_us = frame.sent_us;
            self.sample_bytes += frame.bytes as u64;
            self.sample_acks += 1;
            self.probe_bytes += frame.bytes as u64;
            self.probe_acks += 1;
            self.probe_drops += drops_in_interval;
        }
        self.bytes -= frame.bytes;
        self.frames.pop_front();
        self.acknowledged += 1;
        self.last_progress_us = now;
        self.update(now);
        true
    }

    fn record_depth(&mut self, captured: u64, now: u64, viewer_wait_us: u64) {
        let total = now - now.min(captured);
        let wait = if viewer_wait_us <= total { viewer_wait_us } else { 0 };
        let kept_before = if self.transport_available { 2 * self.frame_interval_us() } else { self.standing_window_us() };
        self.network.forget(now, kept_before);
        self.depth.push(now, total, Self::BASE_WINDOW_US);
        self.peak.push(now, total, Self::BASE_WINDOW_US);
        self.held.push(now, wait, Self::BASE_WINDOW_US);
        self.network.push(now, total - wait, Self::BASE_WINDOW_US);
        let kept = if self.transport_available { 2 * self.frame_interval_us() } else { self.standing_window_us() };
        self.depth.forget(now, kept);
    }

    fn expire_delivery(&mut self, now: u64) {
        while self.delivery_samples.front().is_some_and(|s| now - now.min(s.time_us) >= Self::DELIVERY_WINDOW_US) {
            self.delivery_samples.pop_front();
        }
        self.delivery_rate_bps = self.delivery_samples.front().map_or(0, |s| s.rate_bps);
    }

    pub fn sample_transport(&mut self, sample: &TransportSample, now: u64) {
        let progress = !self.transport_available || sample.bytes_acked > self.transport.bytes_acked;
        if !self.transport_available {
            self.last_transport_update_us = now;
        }
        self.transport = *sample;
        self.transport_available = true;
        self.expire_delivery(now);
        if progress && !sample.app_limited && sample.delivery_rate_bps != 0 {
            if self.delivery_samples.is_empty() {
                self.last_transport_update_us = now;
            }
            while self.delivery_samples.back().is_some_and(|s| s.rate_bps <= sample.delivery_rate_bps) {
                self.delivery_samples.pop_back();
            }
            self.delivery_samples.push_back(DeliverySample { time_us: now, rate_bps: sample.delivery_rate_bps });
        }
        self.update(now);
    }

    pub fn clear_transport(&mut self) {
        if !self.transport_available {
            return;
        }
        self.transport = TransportSample::default();
        self.transport_available = false;
        self.delivery_rate_bps = 0;
        self.last_transport_update_us = 0;
        self.delivery_samples.clear();
        self.sample_start_us = 0;
        self.sample_bytes = 0;
        self.sample_acks = 0;
        self.previous_sent_us = 0;
        self.probe_start_us = 0;
        self.probe_bytes = 0;
        self.probe_acks = 0;
        self.probe_drops = 0;
        self.encoder_drop_times.clear();
        self.last_ack_us = 0;
        self.delivery_span_start_us = 0;
        self.delivery_span_first_sent_us = 0;
        self.delivery_span_bytes = 0;
        self.delivery_span_frames = 0;
        self.delivery_span_stretched = 0;
        self.delivery_span_slow_acks = 0;
        self.delivery_span_drops = 0;
        self.delivery_span_flow_limited = false;
        self.acked_delivery_bps = 0.0;
        self.last_delivery_update_us = 0;
        self.last_frame_overload = false;
        self.goodput_bps = 0.0;
        self.update_window();
    }

    fn window_with_transport(&mut self) {
        let fps = u64::from(self.frame_rate);
        let count = if self.transport.min_rtt_us != 0 {
            ((2 * self.transport.min_rtt_us.min(Self::TIMEOUT_US) + self.viewer_wait_us()) * fps + 999_999) / 1_000_000 + 2
        } else {
            (Self::PAUSE_AGE_US * fps + 999_999) / 1_000_000
        };
        self.window = clamp_u64(count, 2, u64::from(self.frame_limit())) as u32;
    }

    fn window_without_transport(&mut self) {
        let raw = if self.acknowledged != 0 {
            let capped_peak = self.peak_depth_us().min(self.admission_age_us());
            clamp_f64((capped_peak as f64 * f64::from(self.frame_rate) / 1_000_000.0).ceil() + 2.0, 2.0, f64::from(self.frame_limit())) as u32
        } else {
            1
        };
        // Slow-start the frame window after a slow initial IDR (>= 250 ms) until 4 frames are acked (2 frames
        // while measuring the first backlogged inter-ACK rate) so a single slow keyframe cannot blast a burst.
        self.window = if self.acknowledged < 4 && self.peak_depth_us() >= Self::PAUSE_AGE_US {
            raw.min(if self.acknowledged <= 2 { 2 } else { 3 })
        } else {
            raw
        };
    }

    fn update_window(&mut self) {
        if self.transport_available {
            self.window_with_transport()
        } else {
            self.window_without_transport()
        }
    }

    fn bitrate_with_transport(&mut self, now: u64) {
        self.expire_delivery(now);
        let elapsed = now - now.min(self.last_transport_update_us);
        self.last_transport_update_us = now;
        let probe = if self.transport.app_limited || self.delivery_rate_bps == 0 {
            Self::headroom_bitrate(self.target_bitrate, self.max_bitrate, elapsed, self.sender_queue_us(), self.frame_interval_us(), self.oldest_age(now), self.transport_age_limit_us())
        } else {
            0
        };
        if self.delivery_rate_bps != 0 {
            let desired = clamp_f64(self.delivery_rate_bps as f64 * 0.85, self.min_bitrate as f64, self.max_bitrate as f64);
            if !self.transport.app_limited || desired > self.target_bitrate as f64 {
                let weight = 1.0 - (-(elapsed as f64) / Self::BITRATE_SMOOTHING_US as f64).exp();
                let target = self.target_bitrate as f64;
                self.target_bitrate = clamp_u64((target + (desired - target) * weight).round() as u64, self.min_bitrate, self.max_bitrate);
            }
        }
        self.target_bitrate = self.target_bitrate.max(probe);
    }

    /// Smoothed wire-only RTT above the 10 s minimum wire RTT; returns `u64::MAX` before samples arrive.
    pub fn wire_queue_us(&self) -> u64 {
        if self.min_wire_rtt.is_empty() || self.acknowledged == 0 {
            return u64::MAX;
        }
        let base = self.min_wire_rtt.overall(0) as f64;
        if self.wire_rtt_us > base { (self.wire_rtt_us - base) as u64 } else { 0 }
    }

    /// Recent 1 s peak wire-only RTT above the 10 s minimum wire RTT; catches serialization bursts on constrained links.
    pub fn wire_spread_us(&self, now: u64) -> u64 {
        if self.min_wire_rtt.is_empty() || self.acknowledged < 4 {
            return u64::MAX;
        }
        let base = self.min_wire_rtt.overall(0);
        let hi = self.peak_wire_rtt.over(now, Self::FAST_PROBE_SPREAD_WINDOW_US, base, 0);
        hi.saturating_sub(base)
    }

    /// Records a frame dropped at `now` (µs) by a low-latency rate-controlled encoder: excuses and counts only for the frame interval containing `now`.
    pub fn encoder_dropped(&mut self, now: u64) {
        if self.encoder_drop_times.len() >= 64 {
            self.encoder_drop_times.pop_front();
        }
        self.encoder_drop_times.push_back(now);
    }

    fn bitrate_without_transport(&mut self, now: u64) {
        if !self.frames.is_empty() {
            let age = self.oldest_age(now);
            self.waiting.push(now, age, Self::BASE_WINDOW_US);
            let window = self.standing_window_us();
            self.depth.forget(now, window);
            let window = self.standing_window_us();
            self.network.forget(now, window);
        }
        let busy = self.sample_start_us != 0 && self.sample_acks >= 8 && self.sample_bytes >= 65_536;
        let interval = if self.sample_start_us != 0 { now - now.min(self.sample_start_us) } else { 0 };
        if busy && interval >= 500_000 {
            self.goodput_bps = self.sample_bytes as f64 * 8_000_000.0 / interval as f64;
        }
        let probe_interval = if self.probe_start_us != 0 { now - now.min(self.probe_start_us) } else { 0 };
        let state = self.network_pressure(now);
        let wire_clean = state == Pressure::Clear
            && self.standing_network_queue_us(now) == 0
            && self.wire_queue_us() <= Self::FAST_PROBE_MAX_WIRE_QUEUE_US
            && self.wire_spread_us(now) <= Self::FAST_PROBE_MAX_WIRE_SPREAD_US;
        if !wire_clean {
            self.clean_probes = 0;
        }
        // Clear stale squeeze delivery estimate once the wire is genuinely clear or idle for >= 2 s (S5).
        if self.acked_delivery_bps > 0.0 && (wire_clean || (self.frames.is_empty() && now.wrapping_sub(self.last_delivery_update_us) >= 2_000_000)) {
            self.acked_delivery_bps = 0.0;
            self.last_frame_overload = false;
            self.delivery_span_start_us = 0;
            self.delivery_span_first_sent_us = 0;
            self.delivery_span_bytes = 0;
            self.delivery_span_frames = 0;
            self.delivery_span_stretched = 0;
            self.delivery_span_slow_acks = 0;
            self.delivery_span_drops = 0;
            self.delivery_span_flow_limited = false;
        }
        // Wire-clean gating (queue <= 15 ms, 1 s spread <= 25 ms) guards fast probing before congestion.
        // Once congestion has occurred (`saw_congestion`), fast probing ONLY recovers back to `proven_bitrate`
        // (highest clean carried rate before congestion, after 1 wire-clean slow probe, with a 1 s cooldown below
        // half) and clamps strictly there; permanent thin links (`proven_bitrate == 0`) and probing above
        // `proven_bitrate` stay strictly on conservative +10%/s.
        let recovering_to_proven = wire_clean && self.saw_congestion && self.proven_bitrate > self.target_bitrate;
        let deep_recovery = recovering_to_proven && self.target_bitrate < self.proven_bitrate / 2;
        let cooldown_us = if deep_recovery { Self::FAST_PROBE_DEEP_RECOVERY_COOLDOWN_US } else { 2_000_000 };
        let dec_cooldown_ok = !self.saw_congestion || now.wrapping_sub(self.last_decrease_us) >= cooldown_us;
        let fast_allowed = wire_clean && (!self.saw_congestion || (recovering_to_proven && self.clean_probes >= 1));
        let probe_rate_bps = if probe_interval > 0 { self.probe_bytes as f64 * 8_000_000.0 / probe_interval as f64 } else { 0.0 };
        // Continuously record honest carried bitrate on a clean uncongested wire so a sudden squeeze
        // does not lose link memory (e.g., if congestion hits before the next probe step).
        if wire_clean && !self.saw_congestion {
            if busy && interval >= 500_000 {
                self.proven_bitrate = self.proven_bitrate.max(self.target_bitrate.min(self.goodput_bps.max(0.0) as u64));
            }
            if self.probe_acks >= 2 && self.probe_bytes >= 65_536 && probe_interval >= Self::FAST_PROBE_INTERVAL_US {
                self.proven_bitrate = self.proven_bitrate.max(self.target_bitrate.min(probe_rate_bps.max(0.0) as u64));
            }
        }
        let starved = self.probe_drops >= 4 && self.probe_acks >= 1 && self.probe_bytes >= 16_384;
        let demand_fast = self.probe_start_us != 0
            && ((self.probe_acks >= 4 && self.probe_bytes >= 16_384 && probe_rate_bps >= self.target_bitrate as f64 * 0.5)
                || (self.probe_drops > 0 && self.probe_acks >= 2)
                || starved);
        let demand_slow = self.probe_start_us != 0
            && ((self.probe_acks >= 8 && self.probe_bytes >= 65_536) || (self.probe_drops > 0 && self.probe_acks >= 2) || starved);

        let base_cap_us = self.base_depth_us().min(1_000_000);
        let oldest_sent_age_us = self.frames.front().filter(|f| f.sent).map_or(0, |f| now - now.min(f.sent_us));
        let queue_congested = self.frames.len() >= 2 && self.bytes as u64 >= (self.target_bitrate / 80).min(65_536) && state >= Pressure::Congested;
        let delivery_congested = self.acked_delivery_bps > 0.0
            && self.acked_delivery_bps < self.target_bitrate as f64 * 0.80
            && (state >= Pressure::Building
                || self.wire_queue_us() >= 50_000
                || self.last_frame_overload
                || (!self.frames.is_empty() && self.oldest_age(now) >= base_cap_us + self.pause_queue_us() / 2));
        // Require at least one acknowledged frame, exactly 1 frame in flight (multi-frame queues belong to
        // queue_congested with viewer-wait subtraction), and sent_us age above max(base+pause_queue, base+viewer_hold_limit+250ms)
        // so LAN jitter blips, normal viewer holds, slow initial IDRs, and high-RTT fast links never trip it (M2/M5/M7).
        let single_frame_overload = self.acknowledged > 0
            && self.frames.len() == 1
            && self.bytes >= 65_536
            && oldest_sent_age_us >= (base_cap_us + self.pause_queue_us()).max(base_cap_us + Self::VIEWER_HOLD_LIMIT_US + 250_000);

        if (queue_congested || delivery_congested || single_frame_overload) && (self.last_decrease_us == 0 || now.wrapping_sub(self.last_decrease_us) >= 500_000) {
            let mut next = self.target_bitrate * 3 / 4;
            if busy && interval >= 500_000 {
                next = next.min((self.goodput_bps * 0.9) as u64);
            }
            if self.acked_delivery_bps > 0.0 && (delivery_congested || state >= Pressure::Congested) {
                next = next.min((self.acked_delivery_bps * 0.85) as u64);
            }
            self.target_bitrate = self.min_bitrate.max(next);
            self.last_decrease_us = now;
            self.last_increase_us = now;
            self.saw_congestion = true;
            self.clean_probes = 0;
            self.last_frame_overload = false;
            self.probe_start_us = 0;
            self.probe_bytes = 0;
            self.probe_acks = 0;
            self.probe_drops = 0;
        } else if fast_allowed
            && demand_fast
            && probe_interval >= Self::FAST_PROBE_INTERVAL_US
            && (self.last_increase_us == 0 || now.wrapping_sub(self.last_increase_us) >= Self::FAST_PROBE_INTERVAL_US)
            && dec_cooldown_ok
        {
            // Before congestion, record actual clean carried rate as proven; during post-squeeze recovery, clamp strictly at proven_bitrate.
            let carried = self.target_bitrate.min(probe_rate_bps.max(0.0) as u64);
            if !self.saw_congestion {
                self.proven_bitrate = self.proven_bitrate.max(carried);
            }
            let cap = if self.saw_congestion { self.max_bitrate.min(self.proven_bitrate) } else { self.max_bitrate };
            let step = if deep_recovery { (self.target_bitrate * 3) / 5 } else { self.target_bitrate / 4 };
            self.target_bitrate = cap.min(self.target_bitrate + step);
            self.last_increase_us = now;
            self.probe_start_us = 0;
            self.probe_bytes = 0;
            self.probe_acks = 0;
            self.probe_drops = 0;
        } else if demand_slow
            && probe_interval >= 1_000_000
            && state == Pressure::Clear
            && (self.last_increase_us == 0 || now.wrapping_sub(self.last_increase_us) >= 1_000_000)
            && dec_cooldown_ok
        {
            // Conservative +10%/s probe after congestion (above proven_bitrate or on thin links) or when wire spread is high.
            if wire_clean && !self.saw_congestion && probe_rate_bps >= self.target_bitrate as f64 * 0.5 {
                self.proven_bitrate = self.proven_bitrate.max(self.target_bitrate.min(probe_rate_bps.max(0.0) as u64));
            }
            self.target_bitrate = self.max_bitrate.min(self.target_bitrate + self.target_bitrate / 10);
            self.last_increase_us = now;
            if wire_clean {
                self.clean_probes += 1;
            }
            self.probe_start_us = 0;
            self.probe_bytes = 0;
            self.probe_acks = 0;
            self.probe_drops = 0;
        } else if probe_interval >= if self.probe_drops > 0 { 2_000_000 } else { 1_000_000 } {
            self.probe_start_us = 0;
            self.probe_bytes = 0;
            self.probe_acks = 0;
            self.probe_drops = 0;
        }
        if interval >= 1_000_000 {
            self.sample_start_us = now;
            self.sample_bytes = 0;
            self.sample_acks = 0;
        }
    }

    pub fn update(&mut self, now: u64) {
        self.update_window();
        if self.transport_available {
            self.bitrate_with_transport(now)
        } else {
            self.bitrate_without_transport(now)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type F = FlowControl;

    fn configured(min: u64, initial: u64, max: u64, fps: u32) -> F {
        let mut flow = F::default();
        flow.configure(min, initial, max, fps);
        flow
    }

    fn base_sample() -> TransportSample {
        TransportSample { min_rtt_us: 45_000, rtt_us: 50_000, delivery_rate_bps: 10_000_000, bytes_acked: 10_000, snd_cwnd: 20, ..TransportSample::default() }
    }

    /// ACKs arrive after 55ms while capture continues, matching an uncongested 50ms path.
    fn demand(flow: &mut F, count: u32, size: usize, spacing: u64) {
        let mut pending: VecDeque<(u32, u64)> = VecDeque::new();
        for seq in 1..=count {
            let now = u64::from(seq) * spacing;
            while let Some(&(acked, at)) = pending.front() {
                if at > now {
                    break;
                }
                assert!(flow.ack(acked, at, 0));
                pending.pop_front();
            }
            assert!(flow.enqueue(seq, size, now, now) && flow.sent(seq, now));
            pending.push_back((seq, now + 55_000));
        }
        for &(acked, at) in &pending {
            assert!(flow.ack(acked, at, 0));
        }
    }

    #[derive(Default)]
    struct PathRun {
        skipped: u32,
        paused_ticks: u32,
        worst_age: u64,
        min_bitrate: u64,
        bitrate_at_stall: u64,
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate(
        flow: &mut F,
        fps: u32,
        rtt: u64,
        refresh: u64,
        service_gap: u64,
        seconds: u64,
        warmup_us: u64,
        burst: u64,
        stall_at: u64,
        stall_us: u64,
        viewer_wait: u64,
        lifetime_wait: bool,
    ) -> PathRun {
        let mut run = PathRun { min_bitrate: u64::MAX, ..PathRun::default() };
        let mut pending: VecDeque<(u32, u64, u64)> = VecDeque::new();
        let (mut last_ack, mut rng) = (0u64, 12345u64);
        let (mut seq, mut wait_from) = (0u32, u32::MAX);
        let interval = 1_000_000 / u64::from(fps);
        let mut now = 0u64;
        while now < seconds * 1_000_000 {
            while let Some(&(acked, at, captured)) = pending.front() {
                if at > now {
                    break;
                }
                let wait = if lifetime_wait {
                    at - captured
                } else if acked >= wait_from {
                    viewer_wait
                } else {
                    0
                };
                assert!(flow.ack(acked, at, wait));
                pending.pop_front();
            }
            flow.update(now);
            run.worst_age = run.worst_age.max(flow.oldest_age(now));
            if stall_us != 0 && now >= stall_at && run.bitrate_at_stall == 0 {
                run.bitrate_at_stall = flow.target_bitrate;
            }
            if run.bitrate_at_stall != 0 {
                run.min_bitrate = run.min_bitrate.min(flow.target_bitrate);
            }
            let admitted = !flow.paused(now) && flow.frames.len() < flow.window as usize;
            if !admitted {
                if now >= warmup_us {
                    run.skipped += 1;
                    run.paused_ticks += u32::from(flow.paused(now));
                }
                now += interval;
                continue;
            }
            seq += 1;
            assert!(flow.enqueue(seq, (flow.target_bitrate / 8 / u64::from(fps)) as usize, now, now) && flow.sent(seq, now));
            if now >= 2_000_000 && wait_from == u32::MAX {
                wait_from = seq;
            }
            rng = rng.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            let mut at = now + rtt + if wait_from != u32::MAX { viewer_wait } else { 0 } + (rng >> 33) % (refresh + 1);
            if burst != 0 {
                at = at.div_ceil(burst) * burst;
            }
            if stall_us != 0 && at >= stall_at && at < stall_at + stall_us {
                at = stall_at + stall_us;
            }
            if service_gap != 0 {
                at = at.max(last_ack + service_gap);
            }
            at = at.max(last_ack);
            last_ack = at;
            pending.push_back((seq, at, now));
            now += interval;
        }
        run
    }

    #[test]
    fn credit_follows_the_oldest_sent_frame() {
        let mut f = F::default();
        assert!(f.window == 1 && f.target_bitrate == 8_000_000);
        assert!(!f.ack(1, 1, 0));
        assert!(!f.enqueue(2, 1, 10, 10));
        assert!(!f.enqueue(1, 0, 10, 10));
        assert!(!f.enqueue(1, F::MAX_BYTES + 1, 10, 10));
        assert!(f.enqueue(1, 100, 10, 10));
        assert!(!f.ack(1, 20, 0)); // Encoded but unsent is never credit.
        assert!(f.sent(1, 20));
        assert!(!f.ack(2, 30, 0));
        assert!(f.ack(1, 100_020, 0));
        assert!(f.bytes == 0 && f.acknowledged == 1);
        assert!(!f.ack(1, 100_021, 0));
        for seq in 2..10 {
            assert!(f.enqueue(seq, 100, 100_030, 100_030));
        }
        assert!(f.enqueue(10, 100, 100_030, 100_030));
        assert!(f.sent(2, 100_040));
        assert!(!f.sent(4, 100_040));
        assert!(!f.ack(3, 100_050, 0));
        assert!(f.frames.len() == 9 && f.bytes == 900);
        assert!(!f.paused(100_030 + 100_010 + 100_000) && f.paused(100_030 + 100_010 + 200_000));
        assert!(!f.timed_out(3_100_029) && f.timed_out(3_100_030));
        assert!(f.ack(2, 400_000, 0));
        assert!(!f.timed_out(3_100_029) && f.timed_out(3_100_030)); // Trickle ACKs cannot retain an old tail.
    }

    #[test]
    fn frame_interval_rounds_up() {
        let mut sixty = F::default();
        let mut one_twenty = configured(1_000_000, 8_000_000, 40_000_000, 120);
        assert!(sixty.frame_interval_us() == 16_667 && one_twenty.frame_interval_us() == 8_334);
        assert!(sixty.enqueue(1, 100, 1, 1) && sixty.sent(1, 1) && sixty.ack(1, 45_001, 0));
        assert!(one_twenty.enqueue(1, 100, 1, 1) && one_twenty.sent(1, 1) && one_twenty.ack(1, 45_001, 0));
    }

    #[test]
    fn fallback_frame_limit_is_three_seconds_of_frames() {
        for (fps, limit) in [(10u32, 30u32), (30, 90), (60, 180), (120, 360)] {
            let mut fallback_limit = configured(1_000_000, 8_000_000, 40_000_000, fps);
            assert!(fallback_limit.window == 1);
            assert!(fallback_limit.enqueue(1, 1000, 1, 1) && fallback_limit.sent(1, 1));
            assert!(fallback_limit.ack(1, 1_000_001, 0));
            for seq in 2..=limit + 1 {
                assert!(fallback_limit.enqueue(seq, 1000, 1_000_002, 1_000_002));
            }
            assert!(!fallback_limit.enqueue(limit + 2, 1000, 1_000_002, 1_000_002));
            assert!(fallback_limit.frame_bitrate() == fallback_limit.target_bitrate);
            assert!(fallback_limit.sent(2, 1_000_003) && fallback_limit.ack(2, 1_000_004, 0));
            assert!(fallback_limit.enqueue(limit + 2, 1000, 1_000_005, 1_000_005));
        }
    }

    #[test]
    fn byte_cap_pauses_and_rejects() {
        let mut cap = F::default();
        assert!(cap.enqueue(1, F::MAX_BYTES, 1, 1));
        assert!(cap.paused(1));
        assert!(!cap.enqueue(2, 1, 1, 1));
        assert!(cap.sent(1, 2) && cap.ack(1, 3, 0));
        assert!(cap.bytes == 0 && cap.enqueue(2, 1, 4, 4));
    }

    #[test]
    fn bitrate_without_transport_backs_off_and_probes() {
        let mut congested = F::default();
        assert!(congested.enqueue(1, 100_000, 1, 1));
        assert!(congested.enqueue(2, 100_000, 1, 1));
        congested.update(500_001);
        assert!(congested.target_bitrate == 6_000_000);
        congested.update(500_002);
        assert!(congested.target_bitrate == 6_000_000); // Downshift hysteresis.
        let mut now = 1_000_001;
        while now < 10_000_000 {
            congested.update(now);
            now += 500_000;
        }
        assert!(congested.target_bitrate == 1_000_000);

        let mut small = F::default();
        assert!(small.enqueue(1, 100, 1, 1) && small.enqueue(2, 100, 1, 1));
        small.update(1_000_000);
        assert!(small.target_bitrate == 8_000_000); // Tiny updates are not a bandwidth estimate.

        let mut idle = F::default();
        idle.update(900_000_000);
        assert!(idle.target_bitrate == 8_000_000);
        for seq in 1..=20u32 {
            let now = u64::from(seq) * 1_000_000;
            assert!(idle.enqueue(seq, 200, now, now));
            assert!(idle.sent(seq, now));
            assert!(idle.ack(seq, now + 10_000, 0));
        }
        assert!(idle.target_bitrate == 8_000_000);

        let mut recovery = F::default();
        for seq in 1..=180u32 {
            let now = u64::from(seq) * 16_667;
            assert!(recovery.enqueue(seq, 20_000, now, now));
            assert!(recovery.sent(seq, now));
            assert!(recovery.ack(seq, now + 5000, 0));
        }
        // Uncongested low-queue wire (9.6 Mbit/s demand, 5 ms RTT) ramps swiftly to ~2x demand without racing blindly to 40M.
        assert!(recovery.target_bitrate >= 18_000_000 && recovery.target_bitrate <= recovery.max_bitrate);
    }

    #[test]
    fn fast_ramp_climbs_clean_links_and_stays_conservative_with_wire_spread_or_congestion() {
        // 1. Clean low-delay link climbs from 8M past 20M within 1.5 s (even with low-latency encoder drops).
        let mut clean = configured(1_000_000, 8_000_000, 40_000_000, 120);
        for seq in 1..=120u32 {
            let now = 10_000_000 + u64::from(seq) * 12_500;
            if seq % 3 == 0 {
                clean.encoder_dropped(now - 4_000);
            }
            assert!(clean.enqueue(seq, 20_000, now, now));
            assert!(clean.sent(seq, now));
            assert!(clean.ack(seq, now + 3_000, 0));
        }
        assert!(clean.target_bitrate >= 20_000_000);

        // 2. Link with serialization spread (>10 ms wire RTT variance) stays on conservative +10%/s probing.
        let mut constrained = F::default();
        for seq in 1..=180u32 {
            let now = 10_000_000 + u64::from(seq) * 16_667;
            let rtt = if seq % 20 == 1 { 95_000 } else { 55_000 };
            assert!(constrained.enqueue(seq, 20_000, now, now));
            assert!(constrained.sent(seq, now));
            assert!(constrained.ack(seq, now + rtt, 0));
        }
        assert!(constrained.target_bitrate > 8_000_000 && constrained.target_bitrate <= 10_648_000);

        // 3. App-limited traffic (~0.5 Mbit/s, < 50% of 8M target, no encoder drops) must NOT fast-ramp (S47).
        let mut app_limited = configured(1_000_000, 8_000_000, 40_000_000, 60);
        for seq in 1..=180u32 {
            let now = 10_000_000 + u64::from(seq) * 16_667;
            assert!(app_limited.enqueue(seq, 1_050, now, now) && app_limited.sent(seq, now) && app_limited.ack(seq, now + 5_000, 0));
        }
        assert_eq!(app_limited.target_bitrate, 8_000_000);

        // 4. Permanent thin link cut under 4M with no prior proven rate stays strictly conservative (+10%/s forever, M1/M16):
        // even across 5+ seconds (past 2+ slow probes) on a low-spread wire, never re-enables +25%/250 ms probing.
        let mut permanent_thin = configured(1_000_000, 8_000_000, 40_000_000, 60);
        permanent_thin.target_bitrate = 2_000_000;
        assert!(permanent_thin.enqueue(1, 100_000, 10_000_000, 10_000_000) && permanent_thin.sent(1, 10_000_000));
        assert!(permanent_thin.enqueue(2, 100_000, 10_016_667, 10_016_667) && permanent_thin.sent(2, 10_016_667));
        permanent_thin.update(10_500_000);
        assert_eq!(permanent_thin.target_bitrate, 1_500_000);
        assert!(permanent_thin.ack(1, 10_510_000, 0) && permanent_thin.ack(2, 10_520_000, 0));
        let mut tseq = 3u32;
        for i in 0..90u64 {
            let now = 10_600_000 + i * 16_667;
            assert!(permanent_thin.enqueue(tseq, 25_000, now, now) && permanent_thin.sent(tseq, now) && permanent_thin.ack(tseq, now + 5_000, 0));
            tseq += 1;
        }
        assert_eq!(permanent_thin.target_bitrate, 1_500_000);
        for i in 0..240u64 { // 4.0 more seconds (past 2 s cooldown + 3 conservative probes)
            let now = 12_100_000 + i * 16_667;
            assert!(permanent_thin.enqueue(tseq, 25_000, now, now) && permanent_thin.sent(tseq, now) && permanent_thin.ack(tseq, now + 5_000, 0));
            tseq += 1;
        }
        // Strictly +10%/s: 1.5M * 1.1^3 = 1.9965M (never unlocked +25%/250 ms)
        assert!(permanent_thin.target_bitrate > 1_650_000 && permanent_thin.target_bitrate <= 2_250_000);

        // 5. Link that previously proved >= 15M cleanly, then gets squeezed to 1.5M, fast-recovers back to
        // proven_bitrate, clamps there, and climbs strictly at +10%/s above proven_bitrate even after 2+ slow probes (M1/M16).
        let mut squeeze = configured(1_000_000, 8_000_000, 40_000_000, 60);
        let mut sseq = 1u32;
        for i in 0..90u64 {
            let now = 10_000_000 + i * 16_667;
            assert!(squeeze.enqueue(sseq, 35_000, now, now) && squeeze.sent(sseq, now) && squeeze.ack(sseq, now + 5_000, 0));
            sseq += 1;
        }
        let proved_before = squeeze.proven_bitrate;
        assert!(proved_before >= 15_000_000 && proved_before <= 17_500_000);
        squeeze.target_bitrate = 2_000_000;
        let sq1 = sseq;
        assert!(squeeze.enqueue(sq1, 100_000, 12_000_000, 12_000_000) && squeeze.sent(sq1, 12_000_000));
        sseq += 1;
        let sq2 = sseq;
        assert!(squeeze.enqueue(sq2, 100_000, 12_016_667, 12_016_667) && squeeze.sent(sq2, 12_016_667));
        sseq += 1;
        squeeze.update(12_500_000);
        assert_eq!(squeeze.target_bitrate, 1_500_000);
        assert!(squeeze.ack(sq1, 12_510_000, 0) && squeeze.ack(sq2, 12_520_000, 0));
        for i in 0..195u64 { // 3.25 s: fast deep recovery climbs back to proven_bitrate and clamps
            let now = 12_600_000 + i * 16_667;
            assert!(squeeze.enqueue(sseq, 35_000, now, now) && squeeze.sent(sseq, now) && squeeze.ack(sseq, now + 5_000, 0));
            sseq += 1;
        }
        assert!(squeeze.target_bitrate >= 15_000_000 && squeeze.target_bitrate <= proved_before);
        for i in 0..180u64 { // 3.0 more seconds above proven_bitrate (past 2+ slow probes): strictly +10%/s, never racing to 40M
            let now = 15_850_000 + i * 16_667;
            assert!(squeeze.enqueue(sseq, 35_000, now, now) && squeeze.sent(sseq, now) && squeeze.ack(sseq, now + 5_000, 0));
            sseq += 1;
        }
        assert!(squeeze.target_bitrate > proved_before && squeeze.target_bitrate <= proved_before * 14 / 10);

        // 6. Generation reset preserves congestion memory (`saw_congestion`, `proven_bitrate`, and `last_decrease_us` cooldown, S7/S9).
        let prev_proven = squeeze.proven_bitrate;
        let prev_rate = squeeze.target_bitrate;
        let prev_decrease = squeeze.last_decrease_us;
        squeeze.reset_generation();
        assert!(squeeze.saw_congestion && squeeze.proven_bitrate == prev_proven && squeeze.last_decrease_us == prev_decrease && squeeze.target_bitrate == prev_rate);

        // 7. Timestamped encoder drop excuses AND counts ONLY for the interval containing it, surviving pipelined acks,
        // later drops, and idle-gap resets (S5/S51).
        let mut drop_gap = configured(1_000_000, 8_000_000, 40_000_000, 60);
        assert!(drop_gap.enqueue(1, 20_000, 10_000_000, 10_000_000) && drop_gap.sent(1, 10_000_000));
        drop_gap.encoder_dropped(10_020_000);
        assert!(drop_gap.enqueue(2, 20_000, 10_080_000, 10_080_000) && drop_gap.sent(2, 10_080_000));
        // Frame 3 after an idle gap (10.08 -> 10.20s, NO drop inside), followed by a drop at 10.22s and frame 4 at 10.28s:
        assert!(drop_gap.enqueue(3, 20_000, 10_200_000, 10_200_000) && drop_gap.sent(3, 10_200_000));
        drop_gap.encoder_dropped(10_220_000);
        assert!(drop_gap.enqueue(4, 20_000, 10_280_000, 10_280_000) && drop_gap.sent(4, 10_280_000));
        assert!(drop_gap.ack(1, 10_285_000, 0));
        assert!(drop_gap.ack(2, 10_290_000, 0)); // excused by drop at 10.020s despite later drop at 10.220s
        assert_eq!((drop_gap.probe_acks, drop_gap.probe_drops), (2, 1));
        assert!(drop_gap.ack(3, 10_295_000, 0)); // idle gap (10.08 -> 10.20s) NOT excused -> resets probe sample
        assert_eq!((drop_gap.probe_acks, drop_gap.probe_drops), (1, 0));
        assert!(drop_gap.ack(4, 10_300_000, 0)); // gap (10.20 -> 10.28s) excused AND drop at 10.220s counted despite frame 3's reset!
        assert_eq!((drop_gap.probe_acks, drop_gap.probe_drops), (2, 1));
    }

    #[test]
    fn thin_links_and_squeeze_bound_delay_and_settle_under_capacity() {
        struct SimOut {
            end_target: u64,
            p50_ms: f64,
            p95_ms: f64,
            squeeze_p95_ms: f64,
            recovery_sec: Option<f64>,
        }
        fn run_link(phases: &[(u64, f64, u64)], sq_start: Option<u64>, sq_end: Option<u64>) -> SimOut {
            let mut flow = configured(1_000_000, 8_000_000, 20_000_000, 120);
            let mut pending: VecDeque<(u32, u64, u64)> = VecDeque::new();
            let mut wire_free = 0u64;
            let mut last_arrive = 0u64;
            let mut last_ack = 0u64;
            let mut seq = 0u32;
            let mut delays: Vec<u64> = Vec::new();
            let mut sq_delays: Vec<u64> = Vec::new();
            let mut recovered_us: Option<u64> = None;
            let total_us = phases.last().unwrap().0;
            let mut now = 0u64;
            let mut step = 0u64;
            while now < total_us {
                while pending.front().is_some_and(|p| p.2 <= now) {
                    let (aseq, _, aat) = pending.pop_front().unwrap();
                    assert!(flow.ack(aseq, aat, 0));
                }
                flow.update(now);
                if let Some(se) = sq_end {
                    if recovered_us.is_none() && now >= se && flow.target_bitrate >= 16_000_000 {
                        recovered_us = Some(now - se);
                    }
                }
                let &(_, bps, rtt_us) = phases.iter().find(|p| now < p.0).unwrap_or(phases.last().unwrap());
                if !flow.paused(now) && (flow.frames.len() as u32) < flow.window {
                    let emit = seq == 0 || flow.target_bitrate >= 12_000_000 || step % 3 == 0;
                    if !emit {
                        flow.encoder_dropped(now);
                    } else {
                        seq += 1;
                        let frame_bytes = if seq == 1 {
                            200_000usize
                        } else if flow.target_bitrate < 12_000_000 {
                            ((flow.target_bitrate as f64 * 1.3 / 8.0 / 40.0) as usize).max(16_000)
                        } else {
                            ((flow.target_bitrate as f64 / 8.0 / 120.0) as usize).max(16_000)
                        };
                        if flow.enqueue(seq, frame_bytes, now, now) {
                            assert!(flow.sent(seq, now));
                            let ser_us = if bps > 0.0 { (frame_bytes as f64 * 8_000_000.0 / bps).ceil() as u64 } else { 0 };
                            wire_free = wire_free.max(now) + ser_us;
                            let arrive = last_arrive.max(wire_free + rtt_us / 2);
                            last_arrive = arrive;
                            let ack = last_ack.max(arrive + rtt_us / 2);
                            last_ack = ack;
                            let d = arrive.saturating_sub(now);
                            delays.push(d);
                            if let (Some(ss), Some(se)) = (sq_start, sq_end) {
                                if now >= ss && now < se {
                                    sq_delays.push(d);
                                }
                            }
                            pending.push_back((seq, arrive, ack));
                        }
                    }
                }
                step += 1;
                now += 8_333;
            }
            delays.sort_unstable();
            sq_delays.sort_unstable();
            let pct = |v: &[u64], p: f64| if v.is_empty() { 0.0 } else { v[((v.len() - 1) as f64 * p) as usize] as f64 / 1000.0 };
            SimOut {
                end_target: flow.target_bitrate,
                p50_ms: pct(&delays, 0.50),
                p95_ms: pct(&delays, 0.95),
                squeeze_p95_ms: pct(&sq_delays, 0.95),
                recovery_sec: recovered_us.map(|u| u as f64 / 1_000_000.0),
            }
        }

        let two = run_link(&[(5_000_000, 2_000_000.0, 80_000)], None, None);
        assert!(two.end_target <= 2_200_000, "2M end_target too high: {}", two.end_target);
        assert!(two.p50_ms < 500.0 && two.p95_ms < 950.0, "2M delay too high: p50={} p95={}", two.p50_ms, two.p95_ms);

        let five = run_link(&[(5_000_000, 5_000_000.0, 60_000)], None, None);
        assert!(five.end_target <= 5_200_000, "5M end_target too high: {}", five.end_target);
        assert!(five.p50_ms < 250.0 && five.p95_ms < 500.0, "5M delay too high: p50={} p95={}", five.p50_ms, five.p95_ms);

        let sq = run_link(
            &[(2_000_000, 100_000_000.0, 10_000), (5_000_000, 2_000_000.0, 80_000), (10_000_000, 100_000_000.0, 10_000)],
            Some(2_000_000),
            Some(5_000_000),
        );
        assert!(sq.squeeze_p95_ms < 600.0, "squeeze p95 too high: {}", sq.squeeze_p95_ms);
        assert!(sq.recovery_sec.is_some_and(|r| r < 4.0), "squeeze recovery too slow: {:?}", sq.recovery_sec);

        // Low-FPS post-squeeze starvation (~3 fps with active encoder drops at minBitrate) must still unlock
        // recovery on a clear wire rather than deadlocking below 8 fps.
        let mut low_fps = configured(1_000_000, 8_000_000, 20_000_000, 120);
        let mut lseq = 1u32;
        for i in 0..90u64 {
            let now = 1_000_000 + i * 16_667;
            assert!(low_fps.enqueue(lseq, 35_000, now, now) && low_fps.sent(lseq, now) && low_fps.ack(lseq, now + 5_000, 0));
            lseq += 1;
        }
        assert!(low_fps.proven_bitrate >= 15_000_000);
        low_fps.target_bitrate = 1_200_000;
        let c1 = lseq;
        lseq += 1;
        let c2 = lseq;
        lseq += 1;
        assert!(low_fps.enqueue(c1, 100_000, 3_000_000, 3_000_000) && low_fps.sent(c1, 3_000_000));
        assert!(low_fps.enqueue(c2, 100_000, 3_016_667, 3_016_667) && low_fps.sent(c2, 3_016_667));
        low_fps.update(3_500_000);
        assert_eq!(low_fps.target_bitrate, 1_000_000);
        assert!(low_fps.ack(c1, 3_510_000, 0) && low_fps.ack(c2, 3_520_000, 0));
        // Clear wire at ~3.5 fps (every 280 ms) with encoder drops in between for 4.5 s:
        for i in 0..16u64 {
            let now = 3_700_000 + i * 280_000;
            low_fps.encoder_dropped(now - 100_000);
            assert!(low_fps.enqueue(lseq, 50_000, now, now) && low_fps.sent(lseq, now) && low_fps.ack(lseq, now + 5_000, 0));
            lseq += 1;
        }
        assert!(low_fps.target_bitrate >= 4_000_000, "low-fps recovery deadlocked at {}", low_fps.target_bitrate);

        // Sub-1-fps post-squeeze starvation (~1 frame/900 ms with encoder drops & 10 ms periodic update ticks,
        // matching worst-case VideoToolbox at 1 Mbit/s) must still break out and climb back toward proven_bitrate.
        let mut sub_one_fps = configured(1_000_000, 8_000_000, 20_000_000, 120);
        let mut sseq = 1u32;
        for i in 0..90u64 {
            let now = 1_000_000 + i * 16_667;
            assert!(sub_one_fps.enqueue(sseq, 35_000, now, now) && sub_one_fps.sent(sseq, now) && sub_one_fps.ack(sseq, now + 11_000, 0));
            sseq += 1;
        }
        assert!(sub_one_fps.proven_bitrate >= 15_000_000);
        sub_one_fps.target_bitrate = 1_200_000;
        let sc1 = sseq;
        sseq += 1;
        let sc2 = sseq;
        sseq += 1;
        assert!(sub_one_fps.enqueue(sc1, 180_000, 3_000_000, 3_000_000) && sub_one_fps.sent(sc1, 3_000_000));
        assert!(sub_one_fps.enqueue(sc2, 180_000, 3_016_667, 3_016_667) && sub_one_fps.sent(sc2, 3_016_667));
        sub_one_fps.update(3_500_000);
        assert_eq!(sub_one_fps.target_bitrate, 1_000_000);
        assert!(sub_one_fps.ack(sc1, 3_600_000, 0) && sub_one_fps.ack(sc2, 3_700_000, 0));
        let mut t_now = 3_750_000u64;
        let mut next_frame_at = 4_200_000u64;
        while t_now <= 8_700_000 {
            if t_now >= next_frame_at {
                let spacing = if sub_one_fps.target_bitrate < 2_000_000 {
                    900_000
                } else if sub_one_fps.target_bitrate < 5_000_000 {
                    350_000
                } else {
                    100_000
                };
                let drop_step = 8_000u64.max(spacing / 12);
                for d in (1..=10u64).rev() {
                    sub_one_fps.encoder_dropped(t_now - d * drop_step);
                }
                assert!(sub_one_fps.enqueue(sseq, 180_000, t_now, t_now) && sub_one_fps.sent(sseq, t_now) && sub_one_fps.ack(sseq, t_now + 25_000, 0));
                sseq += 1;
                next_frame_at = t_now + spacing;
            }
            sub_one_fps.update(t_now);
            t_now += 10_000;
        }
        assert!(sub_one_fps.target_bitrate >= 15_000_000, "sub-1-fps recovery deadlocked at {}", sub_one_fps.target_bitrate);

        // M5/S11: High-RTT fast link (350 ms RTT, 100 Mbit/s) sending 64-100 KB frames must NOT be misclassified
        // as thin (neither before nor after a prior saw_congestion cut).
        let mut high_rtt = configured(1_000_000, 20_000_000, 40_000_000, 60);
        high_rtt.saw_congestion = true;
        for seq in 1..=20u32 {
            let sent_at = 10_000_000 + u64::from(seq) * 500_000;
            let ack_at = sent_at + 355_000;
            assert!(high_rtt.enqueue(seq, 80_000, sent_at, sent_at) && high_rtt.sent(seq, sent_at));
            high_rtt.update(sent_at + 350_000);
            assert!(high_rtt.ack(seq, ack_at, 0));
        }
        assert!(high_rtt.acked_delivery_bps == 0.0 && !high_rtt.last_frame_overload && high_rtt.target_bitrate >= 20_000_000);

        // M6: App-limited relayed stream (100 ms RTT, 2.5 Mbit/s light typing on 20 Mbit/s target) with jitter
        // spikes and a 60 ms RTT step must NOT record send rate as wire capacity or cut target_bitrate.
        let mut app_relay = configured(1_000_000, 20_000_000, 40_000_000, 60);
        let mut pending_app: VecDeque<(u32, u64)> = VecDeque::new();
        for seq in 1..=180u32 {
            let now = 10_000_000 + u64::from(seq) * 16_667;
            while pending_app.front().is_some_and(|&(_, t)| t <= now) {
                let (s, t) = pending_app.pop_front().unwrap();
                assert!(app_relay.ack(s, t, 0));
            }
            let rtt = if seq >= 60 { 180_000 } else if seq % 15 == 0 { 155_000 } else { 100_000 };
            assert!(app_relay.enqueue(seq, 5_200, now, now) && app_relay.sent(seq, now));
            pending_app.push_back((seq, now + rtt));
            app_relay.update(now);
        }
        for (s, t) in pending_app {
            assert!(app_relay.ack(s, t, 0));
        }
        assert!(app_relay.acked_delivery_bps == 0.0 && !app_relay.saw_congestion && app_relay.target_bitrate >= 20_000_000);

        // M7: A slow first IDR keyframe (450 ms before first ACK, e.g. relayed decoder startup) must NOT trip
        // single_frame_overload or poison saw_congestion, so fast ramp still works once ACKs arrive.
        let mut slow_idr = configured(1_000_000, 8_000_000, 40_000_000, 60);
        assert!(slow_idr.enqueue(1, 200_000, 10_000_000, 10_050_000) && slow_idr.sent(1, 10_050_000));
        for step in 1..=40u64 {
            slow_idr.update(10_050_000 + step * 10_000);
        }
        assert!(!slow_idr.saw_congestion && slow_idr.target_bitrate == 8_000_000);
        assert!(slow_idr.ack(1, 10_500_000, 0));
        assert!(!slow_idr.saw_congestion && slow_idr.target_bitrate == 8_000_000);

        // S8: Permanent thin link draining to 1 frame near its steady wire RTT must keep acked_delivery_bps pacing.
        let mut thin_keep = configured(1_000_000, 8_000_000, 40_000_000, 60);
        assert!(thin_keep.enqueue(1, 60_000, 10_000_000, 10_000_000) && thin_keep.sent(1, 10_000_000) && thin_keep.ack(1, 10_120_000, 0));
        thin_keep.acked_delivery_bps = 4_800_000.0;
        thin_keep.last_delivery_update_us = 10_120_000;
        thin_keep.saw_congestion = true;
        assert!(thin_keep.enqueue(2, 60_000, 10_200_000, 10_200_000) && thin_keep.sent(2, 10_200_000) && thin_keep.ack(2, 10_330_000, 0));
        assert_eq!(thin_keep.acked_delivery_bps, 4_800_000.0);
        // S5: Idle expiry clears acked_delivery_bps after >= 2 s even if the burst ended with delivery_span_frames > 0.
        thin_keep.delivery_span_frames = 1;
        thin_keep.update(12_500_000);
        assert_eq!(thin_keep.acked_delivery_bps, 0.0);
        assert_eq!(thin_keep.delivery_span_frames, 0);

        // M2: Routine 1-frame LAN jitter (35 ms on 5 ms RTT, >=64 KB) and an 80 ms viewer hold across 2 frames
        // (where oldest_sent_age exceeds base+pause_queue while standing_network_queue is 0) must NOT trip single_frame_overload.
        let mut lan = configured(1_000_000, 20_000_000, 40_000_000, 120);
        assert!(lan.enqueue(1, 20_000, 10_000_000, 10_000_000) && lan.sent(1, 10_000_000) && lan.ack(1, 10_005_000, 0));
        assert!(lan.enqueue(2, 80_000, 10_010_000, 10_010_000) && lan.sent(2, 10_010_000));
        lan.update(10_045_000); // 1 frame of 80 KB at 35 ms (> 26.7 ms old base+pause_queue): must NOT cut
        assert!(!lan.saw_congestion && lan.target_bitrate == 20_000_000);
        assert!(lan.ack(2, 10_046_000, 0));
        assert!(lan.enqueue(3, 40_000, 10_050_000, 10_050_000) && lan.sent(3, 10_050_000) && lan.ack(3, 10_135_000, 80_000));
        assert!(lan.enqueue(4, 40_000, 10_140_000, 10_140_000) && lan.sent(4, 10_140_000));
        assert!(lan.enqueue(5, 40_000, 10_148_000, 10_148_000) && lan.sent(5, 10_148_000));
        lan.update(10_215_000); // 75 ms into 80 ms viewer hold with 80 KB in flight across 2 frames: must NOT cut
        assert!(!lan.saw_congestion && lan.target_bitrate == 20_000_000);
        assert!(lan.ack(4, 10_225_000, 80_000) && lan.ack(5, 10_233_000, 80_000));
        assert!(!lan.saw_congestion && lan.target_bitrate == 20_000_000);

        // M3 & S2: A busy 20 Mbit/s, 60 fps stream on a 40 ms RTT link with ONE 400 ms transient stall followed by
        // a fast burst must NOT collapse to ~1-5 Mbit/s (cut stays >= 11 Mbit/s and recovers cleanly).
        let mut stall_busy = configured(1_000_000, 20_000_000, 40_000_000, 60);
        let mut sb_pending: VecDeque<(u32, u64)> = VecDeque::new();
        let mut sb_seq = 0u32;
        for step in 1..=120u64 {
            let now = 10_000_000 + step * 16_667;
            let ack_at = if step >= 40 && step < 64 { 10_000_000 + 64 * 16_667 + (step - 40) * 500 } else { now + 40_000 };
            while sb_pending.front().is_some_and(|&(_, t)| t <= now) {
                let (s, t) = sb_pending.pop_front().unwrap();
                assert!(stall_busy.ack(s, t, 0));
            }
            if !stall_busy.paused(now) && stall_busy.frames.len() < stall_busy.window as usize {
                sb_seq += 1;
                assert!(stall_busy.enqueue(sb_seq, 42_000, now, now) && stall_busy.sent(sb_seq, now));
                sb_pending.push_back((sb_seq, ack_at));
            }
            stall_busy.update(now);
        }
        for (s, t) in sb_pending {
            assert!(stall_busy.ack(s, t, 0));
        }
        assert!(stall_busy.target_bitrate >= 11_000_000, "short stall crushed bitrate to {}", stall_busy.target_bitrate);

        // S6: App-limited 60%-utilized relayed stream (12 Mbit/s on 20 Mbit/s target) with two 55 ms jitter spikes
        // must NOT record send rate as wire capacity or cut target_bitrate.
        let mut mid_app = configured(1_000_000, 20_000_000, 40_000_000, 60);
        let mut ma_pending: VecDeque<(u32, u64)> = VecDeque::new();
        for seq in 1..=90u32 {
            let now = 10_000_000 + u64::from(seq) * 16_667;
            while ma_pending.front().is_some_and(|&(_, t)| t <= now) {
                let (s, t) = ma_pending.pop_front().unwrap();
                assert!(mid_app.ack(s, t, 0));
            }
            let rtt = if seq == 30 || seq == 42 { 155_000 } else { 100_000 };
            assert!(mid_app.enqueue(seq, 25_000, now, now) && mid_app.sent(seq, now));
            ma_pending.push_back((seq, now + rtt));
            mid_app.update(now);
        }
        for (s, t) in ma_pending {
            assert!(mid_app.ack(s, t, 0));
        }
        assert!(mid_app.acked_delivery_bps == 0.0 && mid_app.target_bitrate >= 20_000_000);
    }

    #[test]
    fn sustained_demand_probes_and_gaps_do_not() {
        let mut capped_quality = F::default();
        capped_quality.target_bitrate = 8_800_000;
        demand(&mut capped_quality, 180, 18_000, 33_333); // 4.32 Mbit/s is below 60% of the cap.
        assert!(capped_quality.target_bitrate > 8_800_000);

        let mut bounded = F::default();
        demand(&mut bounded, 1800, 18_000, 33_333);
        assert!(bounded.target_bitrate == 40_000_000);
        assert!(bounded.enqueue(1801, 1_000_000, 61_000_000, 61_000_000));
        assert!(bounded.enqueue(1802, 1_000_000, 61_000_000, 61_000_000));
        bounded.update(61_500_000);
        assert!(bounded.target_bitrate < 40_000_000); // Probing cannot disable congestion backoff.

        let mut tiny_continuous = F::default();
        demand(&mut tiny_continuous, 180, 200, 33_333);
        assert!(tiny_continuous.target_bitrate == 8_000_000);
        let mut discontinuous = F::default();
        demand(&mut discontinuous, 60, 100_000, 100_000);
        assert!(discontinuous.target_bitrate == 8_000_000);

        for target in [8_000_000u64, 17_118_698] {
            let mut queued = F::default();
            queued.target_bitrate = target;
            assert!(queued.enqueue(1, 100_000, 1, 1) && queued.sent(1, 1));
            assert!(queued.ack(1, 5001, 0));
            assert!(queued.enqueue(2, 90_000, 5002, 5002));
            assert!(queued.enqueue(3, 90_000, 5002, 5002));
            queued.update(550_002);
            assert!(queued.target_bitrate < target);
        }

        let mut slow = configured(1_000_000, 8_000_000, 40_000_000, 10);
        demand(&mut slow, 100, 18_000, 100_000);
        assert!(slow.target_bitrate > 8_000_000);
    }

    #[test]
    fn service_deadline_follows_activity() {
        let mut timer = F::default();
        let idle_deadline = timer.service_deadline_us(1, 0);
        assert!(idle_deadline == 100_001);
        assert!(timer.enqueue(1, 1000, 2, 2));
        let active_deadline = timer.service_deadline_us(2, idle_deadline);
        assert!(active_deadline == 10_002);
        assert!(timer.service_deadline_us(10_001, active_deadline) == active_deadline);
        let rearmed_deadline = timer.service_deadline_us(active_deadline, 0);
        assert!(rearmed_deadline == 20_002);
        assert!(timer.sent(1, 10_003) && timer.ack(1, 10_004, 0));
        assert!(timer.service_deadline_us(10_005, rearmed_deadline) == rearmed_deadline);
        assert!(timer.service_deadline_us(rearmed_deadline, 0) == 120_002);
    }

    #[test]
    fn transport_capacity_is_three_seconds() {
        let sample = base_sample();
        for fps in [10u32, 30, 60, 120] {
            let mut capacity = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let mut capacity_sample = sample;
            capacity_sample.min_rtt_us = 2_000_000;
            capacity.sample_transport(&capacity_sample, 1);
            let limit = 3 * fps;
            assert!(capacity.frame_limit() == limit && capacity.window == limit);
            assert!(capacity.admission_age_us() == F::TIMEOUT_US);
            for seq in 1..=limit {
                assert!(!capacity.paused(1));
                assert!(capacity.enqueue(seq, 1, 1, 1) && capacity.sent(seq, 1));
            }
            assert!(capacity.paused(1) && !capacity.enqueue(limit + 1, 1, 1, 1));
            assert!(capacity.ack(1, 1_000_001, 0) && capacity.window == limit);
            assert!(!capacity.paused(1_000_001) && capacity.enqueue(limit + 1, 1, 1_000_001, 1_000_001));
            assert!(!capacity.timed_out(3_000_000) && capacity.timed_out(3_000_001));
        }
    }

    #[test]
    fn transport_sender_queue_scales_frame_bitrate() {
        let sample = base_sample();
        for fps in [10u32, 60, 120] {
            let mut budget = configured(4_000_000, 8_000_000, 40_000_000, fps);
            let mut budget_sample = sample;
            budget_sample.delivery_rate_bps = 8_000_000;
            budget.sample_transport(&budget_sample, 1);
            let interval = budget.frame_interval_us();
            assert!(!budget.paused(1) && budget.frame_bitrate() == 8_000_000);
            budget_sample.notsent_bytes = interval - 1;
            budget.sample_transport(&budget_sample, 1);
            assert!(budget.sender_queue_us() == interval - 1);
            assert!(!budget.paused(1) && budget.frame_bitrate() == 8_000_000);
            budget_sample.notsent_bytes = interval;
            budget.sample_transport(&budget_sample, 1);
            assert!(!budget.paused(1) && budget.frame_bitrate() == 8_000_000);
            budget_sample.notsent_bytes = 2 * interval;
            budget.sample_transport(&budget_sample, 1);
            assert!(!budget.paused(1) && budget.frame_bitrate() == 5_000_000);
            assert!(budget.enqueue(1, 1, 1, 1) && budget.sent(1, 1));
            budget_sample.notsent_bytes = 3 * interval - 1;
            budget.sample_transport(&budget_sample, 1);
            assert!(!budget.paused(1) && budget.frame_bitrate() > 2_000_000 && budget.frame_bitrate() < 5_000_000);
            budget_sample.notsent_bytes = 3 * interval;
            budget.sample_transport(&budget_sample, 1);
            assert!(budget.paused(1) && budget.frame_bitrate() == 2_000_000);
            assert!(budget.frame_bitrate() < budget.min_bitrate && budget.target_bitrate == 8_000_000);
            budget_sample.notsent_bytes = 3 * interval + 1;
            budget.sample_transport(&budget_sample, 1);
            assert!(budget.paused(1) && budget.frame_bitrate() == 2_000_000);
            budget_sample.notsent_bytes = 0;
            budget.sample_transport(&budget_sample, 1);
            assert!(!budget.paused(1) && budget.frame_bitrate() == 8_000_000);
        }
    }

    #[test]
    fn delivery_rate_is_the_windowed_maximum() {
        let sample = base_sample();
        let mut estimator = F::default();
        estimator.sample_transport(&sample, 0);
        let mut lower = sample;
        lower.delivery_rate_bps = 6_000_000;
        lower.bytes_acked += 10_000;
        estimator.sample_transport(&lower, 500_000);
        assert!(estimator.delivery_rate_bps == 10_000_000);
        lower.bytes_acked += 10_000;
        estimator.sample_transport(&lower, 999_999);
        assert!(estimator.delivery_rate_bps == 10_000_000);
        estimator.update(1_000_000);
        assert!(estimator.delivery_rate_bps == 6_000_000);
        lower.delivery_rate_bps = 20_000_000;
        estimator.sample_transport(&lower, 1_200_000);
        assert!(estimator.delivery_rate_bps == 6_000_000);
        estimator.sample_transport(&lower, 1_999_999);
        assert!(estimator.delivery_rate_bps == 0);
    }

    #[test]
    fn app_limited_samples_never_lower_the_target() {
        let sample = base_sample();
        let mut limited = F::default();
        let mut app_limited = sample;
        app_limited.app_limited = true;
        app_limited.delivery_rate_bps = 1_000_000;
        limited.sample_transport(&app_limited, 1);
        app_limited.bytes_acked += 10_000;
        limited.sample_transport(&app_limited, 500_001);
        assert!(limited.delivery_rate_bps == 0 && limited.target_bitrate > 8_000_000);
        let mut eligible = sample;
        eligible.delivery_rate_bps = 6_000_000;
        eligible.bytes_acked = 30_000;
        limited.sample_transport(&eligible, 500_002);
        let limited_target = limited.target_bitrate;
        app_limited.delivery_rate_bps = 100_000_000;
        app_limited.bytes_acked = 40_000;
        limited.sample_transport(&app_limited, 750_002);
        limited.update(800_002);
        assert!(limited.delivery_rate_bps == 6_000_000 && limited.target_bitrate >= limited_target);
        let cached_target = limited.target_bitrate;
        app_limited.bytes_acked += 10_000;
        limited.sample_transport(&app_limited, 1_500_002);
        assert!(limited.delivery_rate_bps == 0 && limited.target_bitrate >= cached_target);
    }

    #[test]
    fn headroom_probe_grows_only_while_the_queue_is_empty() {
        let sample = base_sample();
        for app_limited_sample in [true, false] {
            let mut probing = F::default();
            let mut sparse_probing = F::default();
            let mut headroom = sample;
            headroom.app_limited = app_limited_sample;
            headroom.delivery_rate_bps = if app_limited_sample { 1_000_000 } else { 0 };
            probing.sample_transport(&headroom, 1);
            sparse_probing.sample_transport(&headroom, 1);
            let mut elapsed = 100_000u64;
            while elapsed <= 8_000_000 {
                let previous = probing.target_bitrate;
                headroom.bytes_acked += 10_000;
                probing.sample_transport(&headroom, elapsed + 1);
                probing.update(elapsed + 1);
                assert!(probing.target_bitrate >= previous && probing.target_bitrate <= probing.max_bitrate);
                if elapsed % 500_000 == 0 {
                    sparse_probing.sample_transport(&headroom, elapsed + 1);
                    assert!((probing.target_bitrate as f64 - sparse_probing.target_bitrate as f64).abs() < 100.0);
                }
                if elapsed == 1_000_000 {
                    assert!((probing.target_bitrate as f64 - 10_000_000.0).abs() < 100.0);
                }
                elapsed += 100_000;
            }
            assert!(probing.target_bitrate == probing.max_bitrate);

            for queued_us in [probing.frame_interval_us().div_ceil(2), probing.frame_interval_us() + 1] {
                let mut building = F::default();
                headroom.notsent_bytes = queued_us;
                building.sample_transport(&headroom, 1);
                assert!(building.sender_queue_us() == queued_us);
                building.update(1_000_001);
                assert!(building.target_bitrate == 8_000_000);
            }

            let mut stale = F::default();
            headroom.notsent_bytes = 0;
            stale.sample_transport(&headroom, 1);
            assert!(stale.enqueue(1, 1000, 1, 1) && stale.sent(1, 1));
            assert!(stale.sender_queue_us() == 0);
            stale.update(1 + stale.admission_age_us());
            stale.update(1_000_001);
            assert!(stale.target_bitrate == 8_000_000);
        }
    }

    #[test]
    fn target_smooths_toward_delivery_within_limits() {
        let sample = base_sample();
        let mut smoothed = F::default();
        let mut frequent = F::default();
        let mut fast = sample;
        fast.delivery_rate_bps = 20_000_000;
        smoothed.sample_transport(&fast, 0);
        frequent.sample_transport(&fast, 0);
        assert!(smoothed.target_bitrate == 8_000_000);
        smoothed.update(500_000);
        let mut now = 10_000;
        while now <= 500_000 {
            frequent.update(now);
            now += 10_000;
        }
        assert!(smoothed.target_bitrate > 13_600_000 && smoothed.target_bitrate < 13_800_000);
        assert!((smoothed.target_bitrate as f64 - frequent.target_bitrate as f64).abs() < 100.0);
        assert!(smoothed.notsent_lowat() > 56_000 && smoothed.notsent_lowat() < 58_000);

        let low_budget = configured(1_000_000, 1_000_000, 40_000_000, 60);
        assert!(low_budget.notsent_lowat() == 16_384);

        let mut clamped = configured(4_000_000, 8_000_000, 12_000_000, 60);
        fast.delivery_rate_bps = 100_000_000;
        clamped.sample_transport(&fast, 0);
        let mut now = 500_000;
        while now <= 10_000_000 {
            fast.bytes_acked += 10_000;
            clamped.sample_transport(&fast, now);
            assert!(clamped.target_bitrate >= 8_000_000 && clamped.target_bitrate <= 12_000_000);
            now += 500_000;
        }
        assert!(clamped.target_bitrate >= 11_999_000);
        fast.delivery_rate_bps = 1_000_000;
        let mut now = 10_500_000;
        while now <= 22_000_000 {
            fast.bytes_acked += 10_000;
            clamped.sample_transport(&fast, now);
            assert!(clamped.target_bitrate >= 4_000_000 && clamped.target_bitrate <= 12_000_000);
            now += 500_000;
        }
        assert!(clamped.target_bitrate <= 4_001_000 && clamped.notsent_lowat() == 16_667);
    }

    #[test]
    fn sender_queue_counts_unsent_frames_and_kernel_bytes() {
        let sample = base_sample();
        let mut queued = F::default();
        queued.sample_transport(&sample, 1);
        assert!(queued.enqueue(1, 20_000, 1, 1));
        assert!(queued.sender_queue_us() == 16_000 && !queued.paused(1));
        assert!(queued.enqueue(2, 1000, 1, 1));
        assert!(queued.sender_queue_us() == 16_800 && !queued.paused(1));
        assert!(queued.frame_bitrate() < queued.target_bitrate);
        assert!(queued.sent(1, 2));
        assert!(queued.sender_queue_us() == 800 && !queued.paused(2));
        let mut buffered = sample;
        buffered.notsent_bytes = 10_000;
        buffered.application_queued_bytes = 10_000;
        queued.sample_transport(&buffered, 3);
        assert!(queued.sender_queue_us() == 16_800 && !queued.paused(3));
        assert!(queued.frame_bitrate() < queued.target_bitrate);
        assert!(queued.sent(2, 4));
        assert!(queued.sender_queue_us() == 16_000 && !queued.paused(4));
        queued.sample_transport(&sample, 5);
        assert!(queued.bytes == 21_000 && queued.sender_queue_us() == 0 && !queued.paused(5));

        let mut startup = F::default();
        let mut zero_rate = sample;
        zero_rate.delivery_rate_bps = 0;
        startup.sample_transport(&zero_rate, 1);
        assert!(startup.enqueue(1, 17_000, 1, 1));
        assert!(startup.target_bitrate == 8_000_000 && startup.delivery_rate_bps == 0);
        assert!(startup.sender_queue_us() == 17_000 && !startup.paused(1));
        assert!(startup.frame_bitrate() < startup.target_bitrate);
        assert!(startup.sent(1, 2));
        assert!(startup.sender_queue_us() == 0 && !startup.paused(2));
    }

    #[test]
    fn transport_window_follows_the_minimum_round_trip() {
        let sample = base_sample();
        let mut lossy = F::default();
        let mut high_rtt = sample;
        high_rtt.min_rtt_us = 200_000;
        high_rtt.rtt_us = 600_000;
        high_rtt.total_retrans = 12;
        lossy.sample_transport(&high_rtt, 1);
        let lossy_window = lossy.window;
        for seq in 1..=12 {
            assert!(lossy.enqueue(seq, 100_000, 1, 1) && lossy.sent(seq, 1));
        }
        lossy.update(300_001);
        assert!(lossy.window > 8 && lossy.window == lossy_window && !lossy.paused(300_001));
        assert!(lossy.target_bitrate >= 8_000_000);
        high_rtt.total_retrans += 10;
        high_rtt.rtt_us = 1_000_000;
        lossy.sample_transport(&high_rtt, 300_002);
        assert!(lossy.window == lossy_window && lossy.target_bitrate >= 8_000_000);
        assert!(lossy.ack(1, 300_003, 0));
        assert!(lossy.ack_rtt_us > 300_000.0 && lossy.window == lossy_window && !lossy.paused(300_003));
        assert!(!lossy.paused(1 + lossy.admission_age_us() - 1));
        assert!(lossy.paused(1 + lossy.admission_age_us()));

        let mut low_fps = configured(1_000_000, 8_000_000, 40_000_000, 10);
        low_fps.sample_transport(&high_rtt, 1);
        assert!(low_fps.admission_age_us() == 600_000 && low_fps.window == 6);
        assert!(lossy.admission_age_us() == 433_334 && lossy.window == 26);
        let mut high_fps = configured(1_000_000, 8_000_000, 40_000_000, 120);
        high_fps.sample_transport(&sample, 1);
        assert!(high_fps.admission_age_us() == 106_668 && high_fps.window == 13);
        assert!(high_fps.notsent_lowat() == 16_667);
        assert!(high_fps.enqueue(1, 1, 1, 1) && high_fps.sent(1, 1));
        assert!(high_fps.ack(1, 500_001, 0) && high_fps.window == 13);
        high_fps.clear_transport();
        assert!(high_fps.frame_bitrate() == high_fps.target_bitrate);
        let mut distant = sample;
        distant.min_rtt_us = 2_000_000;
        low_fps.sample_transport(&distant, 2);
        assert!(low_fps.admission_age_us() == F::TIMEOUT_US && low_fps.window == 30);
        for seq in 1..=30 {
            assert!(low_fps.enqueue(seq, 1, 2, 2));
        }
        assert!(!low_fps.enqueue(31, 1, 2, 2) && low_fps.paused(2));
    }

    #[test]
    fn clearing_transport_falls_back() {
        let sample = base_sample();
        let mut fallback = configured(1_000_000, 8_000_000, 40_000_000, 10);
        fallback.sample_transport(&sample, 1);
        assert!(fallback.enqueue(1, 100_000, 1, 1) && fallback.sent(1, 1));
        assert!(fallback.ack(1, 100_001, 0));
        let fallback_target = fallback.target_bitrate;
        fallback.clear_transport();
        assert!(!fallback.transport_available && fallback.delivery_rate_bps == 0);
        assert!(fallback.frame_bitrate() == fallback.target_bitrate);
        assert!(fallback.enqueue(2, 100_000, 100_002, 100_002));
        assert!(fallback.enqueue(3, 100_000, 100_002, 100_002));
        assert!(!fallback.paused(500_001) && fallback.paused(500_002));
        fallback.update(600_002);
        assert!(fallback.target_bitrate < fallback_target && fallback.target_bitrate >= fallback.min_bitrate);
        fallback.clear_transport();
        assert!(fallback.frames.len() == 2 && fallback.target_bitrate < fallback_target);
    }

    #[test]
    fn byte_cap_with_transport_and_its_timeout() {
        let sample = base_sample();
        let mut kernel_cap = F::default();
        kernel_cap.sample_transport(&sample, 1);
        assert!(kernel_cap.enqueue(1, F::MAX_BYTES, 1, 1));
        assert!(kernel_cap.paused(1) && !kernel_cap.enqueue(2, 1, 1, 1));
        assert!(kernel_cap.sent(1, 2) && kernel_cap.ack(1, 3, 0));
        assert!(kernel_cap.enqueue(2, 1, 4, 4) && kernel_cap.sent(2, 4));
        kernel_cap.sample_transport(&sample, 3_000_003);
        assert!(!kernel_cap.timed_out(3_000_003) && kernel_cap.timed_out(3_000_004));
    }

    #[test]
    fn reset_keeps_the_configured_limits() {
        let sample = base_sample();
        let mut session = configured(2_000_000, 9_000_000, 30_000_000, 10);
        session.sample_transport(&sample, 1);
        assert!(session.enqueue(1, 1000, 1, 1) && session.sent(1, 2));
        session.reset();
        assert!(!session.transport_available && session.delivery_rate_bps == 0);
        assert!(session.transport.min_rtt_us == 0 && session.transport.bytes_acked == 0);
        assert!(session.frames.is_empty() && session.bytes == 0 && session.window == 1);
        assert!(session.frame_rate == 10 && session.target_bitrate == 9_000_000);
        assert!(session.min_bitrate == 2_000_000 && session.max_bitrate == 30_000_000);
        assert!(!session.timed_out(9_000_000) && session.enqueue(1, 1000, 9_000_001, 9_000_001));
    }

    #[test]
    fn clean_paths_never_skip() {
        for fps in [60u32, 120] {
            for rtt in [100_000u64, 150_000, 300_000] {
                let mut clean = configured(1_000_000, 8_000_000, 40_000_000, fps);
                let run = simulate(&mut clean, fps, rtt, 16_667, 0, 12, 2_000_000, 0, 0, 0, 0, false);
                assert!(run.skipped == 0);
                assert!(clean.target_bitrate > 16_000_000);
            }
        }
    }

    #[test]
    fn bursty_acks_never_pause() {
        for fps in [60u32, 120] {
            let mut bursty = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let interval = 1_000_000 / u64::from(fps);
            let run = simulate(&mut bursty, fps, 100_000, 0, 0, 20, 2_000_000, 5 * interval, 0, 0, 0, false);
            assert!(run.worst_age >= 100_000 + 3 * interval);
            assert!(run.skipped == 0 && run.paused_ticks == 0);
            assert!(bursty.target_bitrate > 16_000_000);
        }
    }

    #[test]
    fn a_short_hiccup_keeps_the_bitrate() {
        for fps in [60u32, 120] {
            let mut hiccup = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let run = simulate(&mut hiccup, fps, 100_000, 16_667, 0, 30, 0, 0, 10_000_000, 300_000, 0, false);
            assert!(run.min_bitrate > 4_000_000);
            assert!(hiccup.target_bitrate >= run.bitrate_at_stall);
        }
    }

    #[test]
    fn a_viewer_wait_is_not_queue() {
        for fps in [60u32, 120] {
            let mut waiting = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let run = simulate(&mut waiting, fps, 100_000, 0, 0, 9, 2_000_000, 0, 0, 0, 80_000, false);
            assert!(run.paused_ticks == 0 && run.skipped <= fps / 10);
            assert!(waiting.target_bitrate > 12_000_000);
        }

        for fps in [60u32, 120] {
            let mut short_hold = configured(1_000_000, 8_000_000, 40_000_000, fps);
            assert!(simulate(&mut short_hold, fps, 20_000, 0, 0, 12, 2_000_000, 0, 0, 0, 80_000, false).skipped <= fps / 10);
        }
    }

    #[test]
    fn lan_jitter_never_pauses() {
        for fps in [60u32, 120] {
            for base in [5000u64, 20_000] {
                let interval = 1_000_000 / u64::from(fps);
                for jitter in [interval, 2 * interval] {
                    let mut lan = configured(1_000_000, 8_000_000, 40_000_000, fps);
                    let run = simulate(&mut lan, fps, base, jitter, 0, 12, 2_000_000, 0, 0, 0, 0, false);
                    assert!(run.skipped == 0 && run.paused_ticks == 0);
                    assert!(lan.target_bitrate >= 8_000_000);
                }
            }
        }
    }

    #[test]
    fn a_long_stall_pauses_and_recovers() {
        for fps in [60u32, 120] {
            let mut stalled = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let run = simulate(&mut stalled, fps, 100_000, 16_667, 0, 15, 0, 0, 5_000_000, 1_500_000, 0, false);
            assert!(run.paused_ticks > 0 && run.worst_age >= 1_500_000 && run.worst_age < F::TIMEOUT_US);
            assert!(!stalled.paused(15_000_000) && stalled.acknowledged > 10 * u64::from(fps));
        }
    }

    #[test]
    fn a_slow_service_bounds_the_queue() {
        let mut hidden = F::default();
        let hidden_run = simulate(&mut hidden, 60, 100_000, 16_667, 40_000, 20, 0, 0, 0, 0, 0, true);
        assert!(hidden_run.paused_ticks > 0);
        assert!(hidden_run.worst_age < 900_000);

        let mut growing = F::default();
        let grown = simulate(&mut growing, 60, 100_000, 16_667, 40_000, 20, 0, 0, 0, 0, 0, false);
        assert!(grown.paused_ticks > 0 && growing.target_bitrate < 8_000_000);
        assert!(grown.worst_age < 850_000);
    }

    #[test]
    fn byte_budget_pauses_before_a_frame_cannot_fit() {
        let mut budget = F::default();
        for seq in 1..=4 {
            assert!(!budget.paused(1) && budget.enqueue(seq, 1536 * 1024, 1, 1));
        }
        assert!(!budget.paused(1) && budget.enqueue(5, 1536 * 1024, 1, 1) && budget.paused(1));
    }

    #[test]
    fn viewer_wait_is_untrusted_and_read_from_four_bytes() {
        let mut untrusted = F::default();
        assert!(untrusted.enqueue(1, 100, 1, 1) && untrusted.sent(1, 1));
        assert!(untrusted.ack(1, 100_001, 4_294_967_295));
        assert!(untrusted.network_base_depth_us() == 100_000 && untrusted.base_depth_us() == 100_000);
        assert!(untrusted.enqueue(2, 100, 100_002, 100_002) && untrusted.sent(2, 100_002));
        assert!(untrusted.ack(2, 200_002, 100_000));
        assert!(untrusted.network_base_depth_us() == 0 && untrusted.base_depth_us() == 100_000);
        let four = [0u8, 0, 0x27, 0x10];
        assert!(F::ack_wait_us(&four) == 10_000 && F::ack_wait_us(&four[..0]) == 0 && F::ack_wait_us(&four[..3]) == 0);
        let huge = [0xffu8, 0xff, 0xff, 0xff];
        assert!(F::ack_wait_us(&huge) == 4_294_967_295);
    }

    #[test]
    fn a_direct_link_with_a_viewer_hold_never_blocks() {
        for fps in [60u32, 120] {
            let mut direct = configured(1_000_000, 8_000_000, 40_000_000, fps);
            let mut link = TransportSample { min_rtt_us: 2000, rtt_us: 2000, delivery_rate_bps: 40_000_000, snd_cwnd: 20, ..TransportSample::default() };
            let (interval, hold) = (direct.frame_interval_us(), 60_000u64);
            let mut blocked = 0u64;
            let (mut captured, mut acked) = (0u32, 0u32);
            let mut shown_at: VecDeque<u64> = VecDeque::new();
            for tick in 0..3_000_000u64 / 1000 {
                let now = 1 + tick * 1000;
                link.bytes_acked += 5000;
                direct.sample_transport(&link, now);
                while shown_at.front().is_some_and(|&at| at <= now) {
                    acked += 1;
                    assert!(direct.ack(acked, now, hold));
                    shown_at.pop_front();
                }
                if now >= u64::from(captured) * interval + 1 {
                    if direct.paused(now) || shown_at.len() >= direct.window as usize {
                        if now > 1_000_000 {
                            blocked += 1;
                        }
                        continue;
                    }
                    captured += 1;
                    assert!(direct.enqueue(captured, 5000, now, now) && direct.sent(captured, now));
                    shown_at.push_back(now + 2000 + hold);
                }
            }
            assert!(blocked == 0 && captured >= 3 * fps - 2);
        }
    }
}
