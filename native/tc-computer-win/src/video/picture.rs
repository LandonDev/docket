//! A video stream's pictures (docs/computer-protocol.md §30): the size a
//! window is encoded at, and the capture's BGRA as the encoder's NV12 at that
//! size (BT.709, limited range, each output pixel the mean of the pixels it
//! covers). Pure.

use std::sync::Arc;

/// One picture from the capture: 8-bit BGRA rows, top to bottom, `stride` bytes apart.
#[derive(Debug, Clone)]
pub struct Picture {
    pub width: usize,
    pub height: usize,
    pub stride: usize,
    pub bgra: Arc<Vec<u8>>,
    /// when the capture took it, in µs on the service's monotonic clock
    pub at_us: u64,
}

impl Picture {
    /// A picture of one colour, for tests and fakes.
    pub fn solid(width: usize, height: usize, bgra: [u8; 4], at_us: u64) -> Self {
        Picture { width, height, stride: width * 4, bgra: Arc::new(bgra.repeat(width * height)), at_us }
    }
}

/// The window's own pixels scaled down to fit `max_edge` on the long edge, never up, each side even (H.264's
/// 4:2:0 needs it) and at least 2 (`VideoGeometry.picture` on the Mac).
pub fn picture_size(width: usize, height: usize, max_edge: usize) -> (usize, usize) {
    let (w, h) = (width.max(1) as f64, height.max(1) as f64);
    let k = 1f64.min(max_edge as f64 / w.max(h));
    let even = |v: f64| ((v.floor() as usize) & !1).max(2);
    (even(w * k), even(h * k))
}

/// For each output index, the source range it covers when `src` is scaled to `dst` (never empty).
fn spans(src: usize, dst: usize) -> Vec<(usize, usize)> {
    (0..dst)
        .map(|i| {
            let a = i * src / dst;
            let b = ((i + 1) * src).div_ceil(dst).min(src);
            (a, b.max(a + 1).min(src.max(1)))
        })
        .collect()
}

/// The picture as NV12 of `w × h` (both even): `w × h` bytes of Y, then `w × h / 2` of interleaved Cb, Cr.
pub fn to_nv12(p: &Picture, w: usize, h: usize) -> Vec<u8> {
    let mut out = Vec::new();
    to_nv12_into(p, w, h, &mut out);
    out
}

/// `to_nv12` into a buffer kept from frame to frame. The rows go in bands, one a thread: an output row pair
/// reads only its own source rows, so the bands need nothing from each other and the bytes are the same.
pub fn to_nv12_into(p: &Picture, w: usize, h: usize, out: &mut Vec<u8>) {
    // every byte is written below, so a kept buffer is not cleared first
    out.resize(w * h * 3 / 2, 0);
    if p.width == 0 || p.height == 0 || w < 2 || h < 2 {
        return out.fill(0);
    }
    let (xs, ys) = (spans(p.width, w), spans(p.height, h));
    let most = ys.iter().map(|(a, b)| b - a).max().unwrap_or(1) * xs.iter().map(|(a, b)| b - a).max().unwrap_or(1);
    let means = Means::new(most);
    let pairs = h / 2;
    let per = pairs.div_ceil(bands(w * h).min(pairs).max(1));
    let (luma_plane, chroma_plane) = out.split_at_mut(w * h);
    let mut work: Vec<_> = luma_plane.chunks_mut(per * 2 * w).zip(chroma_plane.chunks_mut(per * w)).enumerate().collect();
    let first = work.remove(0);
    let run = |(i, (luma_rows, chroma_rows)): (usize, (&mut [u8], &mut [u8]))| {
        band(p, w, &xs, &ys, &means, i * per * 2, luma_rows, chroma_rows)
    };
    std::thread::scope(|s| {
        for b in work {
            s.spawn(move || run(b));
        }
        run(first);
    });
}

/// How many bands a picture of `pixels` is cut into: one below 640×360, where a thread costs more than it
/// saves, else up to four, so a stream leaves the rest of the computer's cores to him.
fn bands(pixels: usize) -> usize {
    static CORES: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    let cores = *CORES.get_or_init(|| std::thread::available_parallelism().map_or(1, |n| n.get()));
    if pixels < 640 * 360 {
        1
    } else {
        cores.min(4)
    }
}

/// The rounded mean `(s + n / 2) / n` as a multiply and a shift, exact for every sum of `n` bytes while
/// `n < 2^16` (`m = ⌊2^40 / n⌋ + 1`: the error `s·(m·n − 2^40) / 2^40` stays under `1 / n`); past that, divided.
struct Means(Vec<u64>);

impl Means {
    fn new(most: usize) -> Self {
        Means(if most < 1 << 16 { (0..=most as u64).map(|n| (1u64 << 40).checked_div(n).map_or(0, |m| m + 1)).collect() } else { Vec::new() })
    }

    /// The means of three sums of `n` bytes each.
    fn of(&self, sums: [u32; 3], n: u32) -> [u8; 3] {
        match self.0.get(n as usize) {
            Some(m) => sums.map(|s| (((s + n / 2) as u64 * m) >> 40) as u8),
            None => sums.map(|s| ((s + n / 2) / n) as u8),
        }
    }
}

/// The output rows from `y_first` (even) on: the mean B, G and R of each output pixel of two rows at a time,
/// each in a plane of its own so the loops below run many pixels to an instruction, then Y for each pixel and one
/// Cb, Cr per 2×2.
#[allow(clippy::too_many_arguments)]
fn band(p: &Picture, w: usize, xs: &[(usize, usize)], ys: &[(usize, usize)], means: &Means, y_first: usize, luma_rows: &mut [u8], chroma_rows: &mut [u8]) {
    let mut rows = [[vec![0u8; w], vec![0u8; w], vec![0u8; w]], [vec![0u8; w], vec![0u8; w], vec![0u8; w]]];
    let same = p.width == w && p.height == ys.len();
    // a scaled row: the source rows it covers summed down each column first, then across each output pixel's span
    let mut columns = if same { Vec::new() } else { vec![0u32; p.width * 4] };
    for (k, (luma_pair, chroma)) in luma_rows.chunks_exact_mut(2 * w).zip(chroma_rows.chunks_exact_mut(w)).enumerate() {
        for (r, [bs, gs, rs]) in rows.iter_mut().enumerate() {
            let y = y_first + 2 * k + r;
            if same {
                let line = &p.bgra[y * p.stride..y * p.stride + w * 4];
                for (((q, b), g), r) in line.as_chunks::<4>().0.iter().zip(bs.iter_mut()).zip(gs.iter_mut()).zip(rs.iter_mut()) {
                    (*b, *g, *r) = (q[0], q[1], q[2]);
                }
                continue;
            }
            let (y0, y1) = ys[y];
            columns.fill(0);
            for sy in y0..y1 {
                let line = &p.bgra[sy * p.stride..sy * p.stride + p.width * 4];
                for (c, v) in columns.iter_mut().zip(line) {
                    *c += *v as u32;
                }
            }
            for (x, &(x0, x1)) in xs.iter().enumerate() {
                let mut sum = [0u32; 3];
                for q in columns[x0 * 4..x1 * 4].as_chunks::<4>().0 {
                    sum[0] += q[0];
                    sum[1] += q[1];
                    sum[2] += q[2];
                }
                let n = ((y1 - y0) * (x1 - x0)) as u32;
                [bs[x], gs[x], rs[x]] = means.of(sum, n);
            }
        }
        for ([bs, gs, rs], line) in rows.iter().zip(luma_pair.chunks_exact_mut(w)) {
            for (((y, b), g), r) in line.iter_mut().zip(bs).zip(gs).zip(rs) {
                *y = luma(*r as i32, *g as i32, *b as i32);
            }
        }
        let [[b0, g0, r0], [b1, g1, r1]] = &rows;
        for (x, uv) in chroma.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let mean = |a: &[u8], b: &[u8]| (a[2 * x] as i32 + a[2 * x + 1] as i32 + b[2 * x] as i32 + b[2 * x + 1] as i32 + 2) / 4;
            let (b, g, r) = (mean(b0, b1), mean(g0, g1), mean(r0, r1));
            uv[0] = cb(r, g, b);
            uv[1] = cr(r, g, b);
        }
    }
}

/// A stream's NV12, kept from frame to frame: the picture it was made from, at the same size, is not made again,
/// so a still window's repeats cost the encoder alone.
#[derive(Default)]
pub struct Nv12 {
    buf: Vec<u8>,
    /// the picture's buffer and the size it was made at; held, so the buffer cannot go back to the pool meanwhile
    of: Option<(Arc<Vec<u8>>, usize, usize)>,
    /// pictures made into NV12
    pub converted: u64,
}

impl Nv12 {
    pub fn of(&mut self, p: &Picture, w: usize, h: usize) -> &[u8] {
        if !self.of.as_ref().is_some_and(|(b, ow, oh)| Arc::ptr_eq(b, &p.bgra) && (*ow, *oh) == (w, h)) {
            to_nv12_into(p, w, h, &mut self.buf);
            self.of = Some((p.bgra.clone(), w, h));
            self.converted += 1;
        }
        &self.buf
    }
}

/// Whether two pictures hold the same pixels, row by row: a picture after a rest that changed nothing is no change.
pub fn same_pixels(a: &Picture, b: &Picture) -> bool {
    if a.width != b.width || a.height != b.height {
        return false;
    }
    if Arc::ptr_eq(&a.bgra, &b.bgra) {
        return true;
    }
    let row = a.width * 4;
    (0..a.height).all(|y| a.bgra.get(y * a.stride..y * a.stride + row) == b.bgra.get(y * b.stride..y * b.stride + row))
}

/// The capture's picture buffers, used again once no stream holds one: a fresh buffer of 8 to 15 MB a frame
/// costs the system its pages and their zeroing every time.
#[derive(Default)]
pub struct PicturePool {
    held: Vec<Arc<Vec<u8>>>,
}

impl PicturePool {
    /// Buffers kept: the newest picture is held by the capture and each stream, the one before may still be in a mailbox.
    const KEEP: usize = 4;

    /// An empty buffer for the next picture: a kept one nobody else holds, else a new one.
    pub fn take(&mut self, len: usize) -> Vec<u8> {
        let free = self.held.iter().position(|b| Arc::strong_count(b) == 1 && Arc::weak_count(b) == 0 && b.capacity() >= len);
        let mut buf = free.and_then(|i| Arc::try_unwrap(self.held.remove(i)).ok()).unwrap_or_else(|| Vec::with_capacity(len));
        buf.clear();
        buf
    }

    /// The buffer of a picture just made, to be used again once its streams let go of it.
    pub fn keep(&mut self, buf: &Arc<Vec<u8>>) {
        if self.held.len() == Self::KEEP {
            self.held.remove(0);
        }
        self.held.push(buf.clone());
    }
}

// BT.709, limited range, in 1/256ths
fn luma(r: i32, g: i32, b: i32) -> u8 {
    (16 + ((47 * r + 157 * g + 16 * b + 128) >> 8)).clamp(16, 235) as u8
}

fn cb(r: i32, g: i32, b: i32) -> u8 {
    (128 + ((-26 * r - 86 * g + 112 * b + 128) >> 8)).clamp(16, 240) as u8
}

fn cr(r: i32, g: i32, b: i32) -> u8 {
    (128 + ((112 * r - 102 * g - 10 * b + 128) >> 8)).clamp(16, 240) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

/// The conversion as it was before the bands, pixel by pixel: the new one must match it byte for byte.
    fn reference(p: &Picture, w: usize, h: usize) -> Vec<u8> {
        let mut out = vec![0u8; w * h * 3 / 2];
        if p.width == 0 || p.height == 0 {
            return out;
        }
        let (xs, ys) = (spans(p.width, w), spans(p.height, h));
        // the mean BGR of each output pixel of two rows at a time, then Y for each and one Cb, Cr per 2×2
        let mut rows = [vec![[0u32; 3]; w], vec![[0u32; 3]; w]];
        let same = p.width == w && p.height == h;
        for y2 in (0..h).step_by(2) {
            for (r, row) in rows.iter_mut().enumerate() {
                let y = y2 + r;
                if same {
                    let line = &p.bgra[y * p.stride..y * p.stride + w * 4];
                    for (x, px) in row.iter_mut().enumerate() {
                        *px = [line[x * 4] as u32, line[x * 4 + 1] as u32, line[x * 4 + 2] as u32];
                    }
                    continue;
                }
                let (y0, y1) = ys[y];
                for (x, px) in row.iter_mut().enumerate() {
                    let (x0, x1) = xs[x];
                    let mut sum = [0u32; 3];
                    for sy in y0..y1 {
                        let line = &p.bgra[sy * p.stride..];
                        for sx in x0..x1 {
                            sum[0] += line[sx * 4] as u32;
                            sum[1] += line[sx * 4 + 1] as u32;
                            sum[2] += line[sx * 4 + 2] as u32;
                        }
                    }
                    let n = ((y1 - y0) * (x1 - x0)) as u32;
                    *px = [(sum[0] + n / 2) / n, (sum[1] + n / 2) / n, (sum[2] + n / 2) / n];
                }
            }
            for (r, row) in rows.iter().enumerate() {
                let line = &mut out[(y2 + r) * w..(y2 + r + 1) * w];
                for (x, [b, g, rr]) in row.iter().enumerate() {
                    line[x] = luma(*rr as i32, *g as i32, *b as i32);
                }
            }
            let chroma = &mut out[w * h + (y2 / 2) * w..w * h + (y2 / 2 + 1) * w];
            for x2 in (0..w).step_by(2) {
                let mut s = [0i32; 3];
                for px in [rows[0][x2], rows[0][x2 + 1], rows[1][x2], rows[1][x2 + 1]] {
                    for c in 0..3 {
                        s[c] += px[c] as i32;
                    }
                }
                let (b, g, r) = ((s[0] + 2) / 4, (s[1] + 2) / 4, (s[2] + 2) / 4);
                chroma[x2] = cb(r, g, b);
                chroma[x2 + 1] = cr(r, g, b);
            }
        }
        out
    }

    /// Old against new on one picture of noise for each common size, in ms a frame:
    /// `cargo test --release --lib bench_to_nv12 -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn bench_to_nv12() {
        for (sw, sh, w, h) in [(2560, 1440, 1920, 1080), (3840, 2160, 1920, 1080), (1920, 1080, 1920, 1080), (2560, 1600, 1280, 800)] {
            let p = noise(sw, sh, sw * 4, 1);
            let (mut old, mut new, mut out) = (0.0, 0.0, Vec::new());
            for _ in 0..15 {
                let t = std::time::Instant::now();
                std::hint::black_box(reference(&p, w, h));
                old += t.elapsed().as_secs_f64() * 1000.0 / 15.0;
                let t = std::time::Instant::now();
                to_nv12_into(&p, w, h, &mut out);
                std::hint::black_box(&out);
                new += t.elapsed().as_secs_f64() * 1000.0 / 15.0;
            }
            eprintln!("{sw}×{sh} to {w}×{h}: {old:.2} ms, now {new:.2} ms");
        }
    }

    /// A picture of noise, `stride` bytes a row.
    fn noise(width: usize, height: usize, stride: usize, seed: u32) -> Picture {
        let mut s = seed;
        let bgra = (0..stride * height)
            .map(|_| {
                s = s.wrapping_mul(1664525).wrapping_add(1013904223);
                (s >> 24) as u8
            })
            .collect();
        Picture { width, height, stride, bgra: Arc::new(bgra), at_us: 0 }
    }

    #[test]
    fn the_bands_make_the_same_bytes_as_one_pixel_at_a_time() {
        // the same size, down by a little and a lot, odd sources, a stride past the row, and big enough for four bands
        for (sw, sh, stride, w, h) in [
            (640, 400, 2560, 640, 400),
            (1920, 1080, 7680, 1920, 1080),
            (2560, 1440, 10240, 1920, 1080),
            (3840, 2160, 15360, 1920, 1080),
            (2561, 1601, 10300, 1000, 624),
            (1001, 333, 4100, 1000, 332),
            (4000, 3, 16000, 256, 2),
            (7, 5, 28, 2, 2),
        ] {
            let p = noise(sw, sh, stride, (sw * sh) as u32);
            assert_eq!(to_nv12(&p, w, h), reference(&p, w, h), "{sw}×{sh} to {w}×{h}");
        }
    }

    #[test]
    fn a_mean_by_multiplying_is_the_mean_by_dividing() {
        let means = Means::new(1 << 12);
        for n in (1..=64).chain([255, 256, 1000, 4095, 4096]) {
            for s in 0..=255 * n {
                assert_eq!(means.of([s, 0, 0], n)[0] as u32, (s + n / 2) / n, "{s} / {n}");
            }
        }
        // past 2^16 bytes to a mean it divides
        assert_eq!(Means::new(1 << 16).of([255 << 16, 0, 1 << 15], 1 << 16), [255, 0, 1]);
    }

    #[test]
    fn same_pixels_reads_the_rows_not_the_padding() {
        let a = noise(4, 3, 16, 1);
        let mut padded = vec![7u8; 24 * 3];
        for y in 0..3 {
            padded[y * 24..y * 24 + 16].copy_from_slice(&a.bgra[y * 16..y * 16 + 16]);
        }
        let mut b = Picture { width: 4, height: 3, stride: 24, bgra: Arc::new(padded), at_us: 9 };
        assert!(same_pixels(&a, &b));
        Arc::make_mut(&mut b.bgra)[2 * 24 + 15] ^= 1;
        assert!(!same_pixels(&a, &b));
        assert!(!same_pixels(&a, &noise(4, 2, 16, 1)));
    }

    #[test]
    fn the_pool_gives_back_a_buffer_once_no_stream_holds_it() {
        let mut pool = PicturePool::default();
        let picture = Arc::new(pool.take(64));
        let at = picture.as_ptr();
        pool.keep(&picture);
        // a stream still holds it: a new buffer
        let fresh = pool.take(64);
        assert_ne!(fresh.as_ptr(), at);
        // let go: the same buffer, empty
        drop(picture);
        let again = pool.take(64);
        assert_eq!((again.as_ptr(), again.len()), (at, 0));
        // one too small for the picture is not taken
        let small = Arc::new(Vec::with_capacity(8));
        pool.keep(&small);
        let at = small.as_ptr();
        drop(small);
        let fresh = pool.take(64);
        assert_ne!(fresh.as_ptr(), at);
    }

    #[test]
    fn a_repeat_of_the_same_picture_is_not_made_again() {
        let mut nv12 = Nv12::default();
        let p = noise(64, 32, 256, 3);
        let made = nv12.of(&p, 32, 16).to_vec();
        assert_eq!(made, reference(&p, 32, 16));
        // the same picture, as a still window's repeat holds it
        assert_eq!(nv12.of(&p.clone(), 32, 16), &made[..]);
        assert_eq!(nv12.converted, 1);
        // another size, then another picture with the same pixels: each made
        nv12.of(&p, 64, 32);
        let copy = Picture { bgra: Arc::new(p.bgra.to_vec()), ..p.clone() };
        assert_eq!(nv12.of(&copy, 32, 16), &made[..]);
        assert_eq!(nv12.converted, 3);
    }

    #[test]
    fn the_picture_fits_max_edge_never_grows_and_is_even() {
        assert_eq!(picture_size(2560, 1600, 1001), (1000, 624));
        assert_eq!(picture_size(2560, 1600, 3840), (2560, 1600));
        assert_eq!(picture_size(2560, 1600, 1280), (1280, 800));
        assert_eq!(picture_size(1001, 333, 3840), (1000, 332));
        assert_eq!(picture_size(1, 1, 3840), (2, 2));
        assert_eq!(picture_size(4000, 3, 256), (256, 2));
    }

    #[test]
    fn colours_become_bt709_limited_range() {
        let nv12 = |bgra: [u8; 4]| to_nv12(&Picture::solid(4, 2, bgra, 0), 4, 2);
        // white, black, red: Y and the first Cb, Cr
        let white = nv12([255, 255, 255, 255]);
        assert_eq!((white[0], white[8], white[9]), (235, 128, 128));
        let black = nv12([0, 0, 0, 255]);
        assert_eq!((black[0], black[8], black[9]), (16, 128, 128));
        let red = nv12([0, 0, 255, 255]);
        assert_eq!((red[0], red[8], red[9]), (63, 102, 240));
        assert_eq!(red.len(), 4 * 2 * 3 / 2);
    }

    #[test]
    fn a_smaller_picture_takes_the_mean_of_what_it_covers() {
        // 4×4: the left half black, the right half white, to 2×2
        let mut bgra = vec![0u8; 4 * 4 * 4];
        for y in 0..4 {
            for x in 2..4 {
                bgra[(y * 4 + x) * 4..(y * 4 + x) * 4 + 4].copy_from_slice(&[255; 4]);
            }
        }
        let p = Picture { width: 4, height: 4, stride: 16, bgra: Arc::new(bgra), at_us: 0 };
        let out = to_nv12(&p, 2, 2);
        assert_eq!(&out[..4], &[16, 235, 16, 235]);
        // the chroma of the 2×2 block is grey's
        assert_eq!(&out[4..], &[128, 128]);
        // a stride wider than the row is read past
        let mut wide = vec![9u8; 6 * 4 * 2];
        for y in 0..2 {
            wide[y * 24..y * 24 + 16].copy_from_slice(&[255; 16]);
        }
        let p = Picture { width: 4, height: 2, stride: 24, bgra: Arc::new(wide), at_us: 0 };
        assert!(to_nv12(&p, 4, 2)[..8].iter().all(|y| *y == 235));
    }
}

/// The plate a whole screen shows while Windows' secure desktop is up (the lock screen, a UAC prompt, Ctrl+Alt+Del):
/// no capture reaches it and no input types into it, so the last picture is dimmed to a quarter and a padlock is
/// drawn at its middle, rather than a frozen frame that looks live.
pub fn secure_plate(last: &Picture, at_us: u64) -> Picture {
    let (w, h) = (last.width, last.height);
    let mut out = Vec::with_capacity(w * h * 4);
    for y in 0..h {
        let row = &last.bgra[y * last.stride..y * last.stride + w * 4];
        out.extend(row.chunks_exact(4).flat_map(|p| [p[0] / 4, p[1] / 4, p[2] / 4, 255]));
    }
    // the padlock: a body of 4u × 3u under a shackle, a ring of outer radius 1.5u and width 0.5u, cut at its middle
    let u = (w.min(h) as f64 / 24.0).max(2.0);
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0 + u);
    let ink = [235u8, 235, 235, 255];
    for y in 0..h {
        for x in 0..w {
            let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
            let body = (px - cx).abs() <= 2.0 * u && py >= cy - 1.5 * u && py <= cy + 1.5 * u;
            let r = ((px - cx).powi(2) + (py - (cy - 1.5 * u)).powi(2)).sqrt();
            let shackle = py <= cy - 1.5 * u && r <= 1.5 * u && r >= u;
            if body || shackle {
                out[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(&ink);
            }
        }
    }
    Picture { width: w, height: h, stride: w * 4, bgra: Arc::new(out), at_us }
}
