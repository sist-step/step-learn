//! この PC（ログインしている利用者）のプロキシの設定を読む

use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
use windows::Win32::Networking::WinInet::{
    INTERNET_OPTION_PER_CONNECTION_OPTION, INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_OPTION_LISTW, INTERNET_PER_CONN_OPTIONW,
    INTERNET_PER_CONN_PROXY_SERVER, InternetQueryOptionW, PROXY_TYPE_PROXY,
};
use windows::core::PWSTR;

use step_learn_desktop_core::api::proxy_address;

const LIST_SIZE: u32 = size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32;

/// WinINet が確保して返した文字列を読み、解放する
unsafe fn take_string(value: PWSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    let text = unsafe { value.to_string() }.unwrap_or_default();
    let _ = unsafe { GlobalFree(Some(HGLOBAL(value.0.cast()))) };
    text
}

/// この PC に設定されているプロキシ（host:port）。プロキシを自動構成スクリプト（PAC）で決めている PC では None
pub fn address() -> Option<String> {
    let mut options = [INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_PROXY_SERVER].map(|option| INTERNET_PER_CONN_OPTIONW {
        dwOption: option,
        ..Default::default()
    });
    let mut list = INTERNET_PER_CONN_OPTION_LISTW {
        dwSize: LIST_SIZE,
        pszConnection: PWSTR::null(),
        dwOptionCount: options.len() as u32,
        dwOptionError: 0,
        pOptions: options.as_mut_ptr(),
    };
    let mut size = LIST_SIZE;
    let (flags, server) = unsafe {
        InternetQueryOptionW(None, INTERNET_OPTION_PER_CONNECTION_OPTION, Some((&raw mut list).cast()), &mut size).ok()?;
        (options[0].Value.dwValue, take_string(options[1].Value.pszValue))
    };
    if flags & PROXY_TYPE_PROXY == 0 {
        return None;
    }
    proxy_address(&server)
}
