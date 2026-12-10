//! 시스템 모니터 — CPU/GPU/RAM 사용량과 온도.
//!
//! `SensorSource` 구현체를 조합해 2초마다 `sysmon://update` 를 보낸다.
//! 소스가 없거나 실패하면 해당 필드는 `None` 으로 남고 UI 가 숨긴다.
//!
//! **위젯이 떠 있을 때만 잰다** (`sysmon_set_active`). 한 틱이 `nvidia-smi` 프로세스 생성 +
//! LibreHardwareMonitor HTTP + sysinfo 갱신이라, 위젯이 없는 PC(특히 게임 중)에서 상시로 돌면
//! 아무도 보지 않는 값에 비용을 낸다. 꺼져 있으면 `IDLE_SLICE` 마다 깃발만 본다 — 위젯을 띄우면
//! 0.25초 안에 첫 값이 나간다.

mod host;
mod lhm;
mod net;
mod nvidia;
// 커맨드가 이 안에 있다 — `#[tauri::command]` 가 만드는 보조 아이템은 재수출로 따라오지
// 않으므로 모듈째 공개하고 `providers::sysmon::proc::sysmon_set_detail` 로 등록한다.
pub mod proc;

use super::Provider;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Default)]
pub struct GpuSample {
    pub name: String,
    pub temp_c: Option<f32>,
    pub usage: Option<f32>,
    pub mem_used_mb: Option<u64>,
    pub mem_total_mb: Option<u64>,
    pub power_w: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct DiskSample {
    /// `C:` 형태로 정규화된 마운트
    pub mount: String,
    pub name: String,
    pub used: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct NetSample {
    /// 가장 바쁜 인터페이스 이름 (툴팁용)
    pub iface: String,
    pub up_bps: u64,
    pub down_bps: u64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct ProcSample {
    pub name: String,
    /// 전체 CPU 대비 % (코어 합산이 아니다)
    pub cpu: f32,
    /// 사용 중인 메모리 바이트
    pub mem: u64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct SensorSample {
    pub cpu_name: String,
    pub cpu_usage: f32,
    pub cpu_cores: Vec<f32>,
    pub cpu_temp_c: Option<f32>,
    /// CPU 온도 출처 설명 (UI 툴팁용). 없으면 None.
    pub cpu_temp_source: Option<&'static str>,
    pub mem_used: u64,
    pub mem_total: u64,
    pub gpu: Option<GpuSample>,
    pub disks: Vec<DiskSample>,
    pub net: Option<NetSample>,
    /// CPU 상위 프로세스. 위젯이 요청할 때만 채워진다 (`sysmon_set_detail`).
    pub top: Vec<ProcSample>,
}

/// 센서 소스 하나. `sample` 은 자기 필드만 채운다.
pub trait SensorSource: Send {
    fn name(&self) -> &'static str;
    fn sample(&mut self, out: &mut SensorSample);
}

/// 시스템 모니터 위젯이 하나라도 떠 있는가. 프론트가 위젯 수를 세어 0↔1 일 때 알린다.
static ACTIVE: AtomicBool = AtomicBool::new(false);
const INTERVAL: Duration = Duration::from_secs(2);
const IDLE_SLICE: Duration = Duration::from_millis(250);

#[tauri::command]
pub fn sysmon_set_active(active: bool) {
    ACTIVE.store(active, Ordering::Relaxed);
}

pub struct SysmonProvider;

impl Provider for SysmonProvider {
    fn id(&self) -> &'static str {
        "sysmon"
    }

    fn start(&self, app: AppHandle) {
        std::thread::Builder::new()
            .name("sysmon".into())
            .spawn(move || run(app))
            .expect("spawn sysmon thread");
    }
}

fn run(app: AppHandle) {
    let mut sources: Vec<Box<dyn SensorSource>> = vec![
        Box::new(host::HostSource::new()),
        Box::new(net::NetSource::new()),
        Box::new(proc::ProcSource::new()),
        Box::new(nvidia::NvidiaSmiSource::new()),
        Box::new(lhm::LhmSource::new()),
    ];
    log::info!("sysmon sources: {:?}", sources.iter().map(|s| s.name()).collect::<Vec<_>>());
    loop {
        if !ACTIVE.load(Ordering::Relaxed) {
            std::thread::sleep(IDLE_SLICE);
            continue;
        }
        let started = Instant::now();
        let mut out = SensorSample::default();
        for s in sources.iter_mut() {
            s.sample(&mut out);
        }
        if let Err(e) = app.emit("sysmon://update", &out) {
            log::warn!("sysmon emit failed: {e}");
        }
        sleep_until_next(started);
    }
}

/// 다음 틱까지 잔다. 그 사이 위젯이 모두 닫히면 일찍 깬다 — 2초 내내 자고 나서 한 번 더 재는
/// 낭비(nvidia-smi 한 번)를 막는다.
fn sleep_until_next(started: Instant) {
    while started.elapsed() < INTERVAL {
        if !ACTIVE.load(Ordering::Relaxed) {
            return;
        }
        std::thread::sleep(IDLE_SLICE.min(INTERVAL.saturating_sub(started.elapsed())));
    }
}
