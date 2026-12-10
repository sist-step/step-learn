//! 画面を撮る。撮るのはメインの画面だけ

use std::mem::size_of;

use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleBitmap, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC,
    GetDIBits, HALFTONE, ReleaseDC, SRCCOPY, SelectObject, SetStretchBltMode, StretchBlt,
};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};

use step_learn_desktop_core::screen::{self, Shot};

/// メインの画面を、送る大きさに縮めて撮る。撮れなければ None
pub fn capture() -> Option<Shot> {
    let (screen_width, screen_height) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    if screen_width <= 0 || screen_height <= 0 {
        return None;
    }
    let (width, height) = screen::fit(screen_width as u32, screen_height as u32);
    let mut bgra = vec![0u8; width as usize * height as usize * 4];
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            // 高さを負にすると、上の行から順に並ぶ
            biHeight: -(height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let lines = unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return None;
        }
        let memory_dc = CreateCompatibleDC(Some(screen_dc));
        let bitmap = CreateCompatibleBitmap(screen_dc, width as i32, height as i32);
        let previous = SelectObject(memory_dc, bitmap.into());
        // 撮ってからこのプログラムの中で縮めないのは、Windows に縮めさせれば、元の大きさの画素を読み出さずに済むため
        SetStretchBltMode(memory_dc, HALFTONE);
        let copied = StretchBlt(
            memory_dc,
            0,
            0,
            width as i32,
            height as i32,
            Some(screen_dc),
            0,
            0,
            screen_width,
            screen_height,
            SRCCOPY,
        )
        .as_bool();
        // 画素を読み出す前に選択を外すのは、DC に選ばれているビットマップからは読み出せないため
        SelectObject(memory_dc, previous);
        let lines = if copied {
            GetDIBits(
                memory_dc,
                bitmap,
                0,
                height,
                Some(bgra.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(memory_dc);
        ReleaseDC(None, screen_dc);
        lines
    };
    (lines == height as i32).then_some(Shot { bgra, width, height })
}
