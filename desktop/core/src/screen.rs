//! 撮った画面を、先生の画面に送れる大きさの JPEG にする

use std::hash::{DefaultHasher, Hash, Hasher};

use jpeg_encoder::{ColorType, Encoder};

/// 送る画像の幅の上限。元の大きさのまま送らないのは、教室の全部の PC が 2 秒おきに送るので、回線とサーバーのメモリを使いすぎるため
const MAX_WIDTH: u32 = 960;
/// 1 枚の大きさの上限。サーバーが受け取る上限（src/features/lockdown/lockdown.ts の MAX_SCREEN_BYTES）より小さくする
const MAX_BYTES: usize = 280_000;
/// 上限に収まるまで、順に試す画質
const QUALITIES: [u8; 3] = [55, 35, 20];

/// 撮った画面
pub struct Shot {
    /// 青・緑・赤・予備の順に、上の行から並んだ画素
    pub bgra: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// 縦横の比を保って、幅が上限に収まる大きさ
pub fn fit(width: u32, height: u32) -> (u32, u32) {
    if width <= MAX_WIDTH {
        return (width, height);
    }
    let scaled = u64::from(height) * u64::from(MAX_WIDTH) / u64::from(width);
    (MAX_WIDTH, (scaled as u32).max(1))
}

/// 前に送った画面と同じかどうかを比べるための値
pub fn digest(bgra: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    bgra.hash(&mut hasher);
    hasher.finish()
}

/// 青・緑・赤・予備の順に並んだ画素（Windows のビットマップの並び）を JPEG にする。上限に収まらなければ None
pub fn encode(bgra: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let (width, height) = (u16::try_from(width).ok()?, u16::try_from(height).ok()?);
    if bgra.len() != usize::from(width) * usize::from(height) * 4 {
        return None;
    }
    QUALITIES.iter().find_map(|&quality| {
        let mut jpeg = Vec::new();
        Encoder::new(&mut jpeg, quality).encode(bgra, width, height, ColorType::Bgra).ok()?;
        (jpeg.len() <= MAX_BYTES).then_some(jpeg)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_keeps_small_screens_and_shrinks_large_ones() {
        assert_eq!(fit(800, 600), (800, 600));
        assert_eq!(fit(1920, 1080), (960, 540));
        assert_eq!(fit(3840, 2160), (960, 540));
        assert_eq!(fit(2560, 1600), (960, 600));
        assert_eq!(fit(5000, 1), (960, 1));
    }

    #[test]
    fn encodes_a_screen_as_jpeg() {
        let (width, height) = (960u32, 540u32);
        let bgra: Vec<u8> = (0..width * height)
            .flat_map(|i| [(i % 251) as u8, (i / width) as u8, 200, 0])
            .collect();
        let jpeg = encode(&bgra, width, height).unwrap();
        assert_eq!(jpeg[..3], [0xff, 0xd8, 0xff]);
        assert!(jpeg.len() <= MAX_BYTES);
    }

    #[test]
    fn lowers_quality_until_a_busy_screen_fits() {
        let (width, height) = (960u32, 720u32);
        // 圧縮しにくい、でたらめな画素
        let mut seed = 0x2545_f491_4f6c_dd1du64;
        let bgra: Vec<u8> = (0..width * height * 4)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                seed as u8
            })
            .collect();
        let mut best = Vec::new();
        Encoder::new(&mut best, QUALITIES[0])
            .encode(&bgra, width as u16, height as u16, ColorType::Bgra)
            .unwrap();
        assert!(best.len() > MAX_BYTES, "この画像は最初の画質で収まってしまう");
        if let Some(jpeg) = encode(&bgra, width, height) {
            assert!(jpeg.len() <= MAX_BYTES);
        }
    }

    #[test]
    fn refuses_pixels_that_do_not_match_the_size() {
        assert!(encode(&[0; 12], 2, 2).is_none());
        assert!(encode(&[], 70_000, 1).is_none());
    }

    #[test]
    fn digest_changes_with_the_screen() {
        assert_eq!(digest(&[1, 2, 3, 4]), digest(&[1, 2, 3, 4]));
        assert_ne!(digest(&[1, 2, 3, 4]), digest(&[1, 2, 3, 5]));
    }
}
