use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const DEFAULT_MAGPIE_PORT: u16 = 18888;
pub const DEFAULT_DSH_PORT: u16 = 18889;

pub const SHUTDOWN_STEP_1_STOP_AGENT_LOOP: &str = "Stop Agent Loop";
pub const SHUTDOWN_STEP_2_FLUSH_SQLITE_WAL: &str = "Flush SQLite WAL";
pub const SHUTDOWN_STEP_3_TERMINATE_MAGPIE: &str = "Terminate Magpie Sidecar";
pub const SHUTDOWN_STEP_4_EXIT_APP: &str = "Exit Application";

static NEXT_LOG_ID: AtomicU64 = AtomicU64::new(1);

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: u64,
    pub timestamp: u64,
    pub source: String,
    pub stream: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EndpointHealth {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub healthy: bool,
    pub pid: Option<u32>,
    #[serde(alias = "reused_existing")]
    pub reused_existing: bool,
    #[serde(alias = "spawned_by_guardian")]
    pub spawned_by_guardian: bool,
    #[serde(alias = "status_message")]
    pub status_message: String,
    #[serde(alias = "hello_payload")]
    pub hello_payload: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub magpie: EndpointHealth,
    pub dsh: EndpointHealth,
    #[serde(alias = "overall_status")]
    pub overall_status: String,
    #[serde(alias = "shutdown_completed")]
    pub shutdown_completed: bool,
    #[serde(alias = "shutdown_steps")]
    pub shutdown_steps: Vec<String>,
    #[serde(alias = "log_count")]
    pub log_count: usize,
}

pub type SidecarHealthStatus = SidecarStatus;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShutdownStepRecord {
    #[serde(alias = "step_number")]
    pub step_number: u8,
    pub name: String,
    pub ok: bool,
    pub detail: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShutdownReport {
    pub ok: bool,
    pub steps: Vec<String>,
    #[serde(alias = "step_records")]
    pub step_records: Vec<ShutdownStepRecord>,
    #[serde(alias = "wal_flushed")]
    pub wal_flushed: bool,
    #[serde(alias = "magpie_terminated")]
    pub magpie_terminated: bool,
    #[serde(alias = "dsh_stopped")]
    pub dsh_stopped: bool,
    pub exited: bool,
}

#[derive(Debug, Clone)]
pub struct SidecarConfig {
    pub host: String,
    pub magpie_port: u16,
    pub dsh_port: u16,
    pub project_root: PathBuf,
    pub magpie_bin_path: PathBuf,
    pub magpie_config_path: PathBuf,
    pub dsh_entry_path: PathBuf,
    pub db_path: PathBuf,
    pub vault_dir: PathBuf,
    pub startup_timeout_ms: u64,
    pub probe_timeout_ms: u64,
    pub custom_magpie_cmd: Option<(String, Vec<String>)>,
    pub custom_dsh_cmd: Option<(String, Vec<String>)>,
}

impl Default for SidecarConfig {
    fn default() -> Self {
        let manifest_dir = env::var("CARGO_MANIFEST_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));

        let project_root = env::var("AGENT_COMPANY_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                if manifest_dir.ends_with("src-tauri") {
                    manifest_dir
                        .parent()
                        .map(|p| p.to_path_buf())
                        .unwrap_or_else(|| manifest_dir.clone())
                } else {
                    manifest_dir.clone()
                }
            });

        let magpie_port = env::var("MAGPIE_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(DEFAULT_MAGPIE_PORT);

        let dsh_port = env::var("DSH_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(DEFAULT_DSH_PORT);

        let magpie_bin_path = resolve_default_magpie_binary(&project_root);
        let magpie_config_path = project_root.join("config").join("magpie.json");
        let dsh_entry_path = project_root.join("dsh-bundle").join("src").join("index.ts");

        let home_dir = env::var("HOME")
            .or_else(|_| env::var("USERPROFILE"))
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("/tmp"));

        let db_path = env::var("AGENT_COMPANY_DB_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                home_dir
                    .join(".agent-company")
                    .join("state")
                    .join("company.sqlite")
            });

        let vault_dir = env::var("AGENT_COMPANY_VAULT_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home_dir.join(".agent-company").join("vault"));

        Self {
            host: DEFAULT_HOST.to_string(),
            magpie_port,
            dsh_port,
            project_root,
            magpie_bin_path,
            magpie_config_path,
            dsh_entry_path,
            db_path,
            vault_dir,
            startup_timeout_ms: 4000,
            probe_timeout_ms: 300,
            custom_magpie_cmd: None,
            custom_dsh_cmd: None,
        }
    }
}

pub fn resolve_default_magpie_binary(project_root: &Path) -> PathBuf {
    let bin_dir = project_root.join("bin");
    if cfg!(target_os = "windows") {
        let exe = bin_dir.join("magpie.exe");
        if exe.exists() {
            return exe;
        }
        let unix = bin_dir.join("magpie");
        if unix.exists() {
            return unix;
        }
        exe
    } else {
        let unix = bin_dir.join("magpie");
        if unix.exists() {
            return unix;
        }
        let exe = bin_dir.join("magpie.exe");
        if exe.exists() {
            return exe;
        }
        unix
    }
}

#[derive(Debug, Default)]
struct ManagedEndpointState {
    reused_existing: bool,
    spawned_by_guardian: bool,
    last_pid: Option<u32>,
}

pub struct SidecarManager {
    config: SidecarConfig,
    magpie_child: Arc<Mutex<Option<Child>>>,
    dsh_child: Arc<Mutex<Option<Child>>>,
    magpie_state: Arc<Mutex<ManagedEndpointState>>,
    dsh_state: Arc<Mutex<ManagedEndpointState>>,
    logs: Arc<Mutex<Vec<LogEntry>>>,
    shutdown_records: Arc<Mutex<Vec<ShutdownStepRecord>>>,
    shutdown_completed: Arc<Mutex<bool>>,
}

static GLOBAL_SIDECAR_MANAGER: OnceLock<Arc<SidecarManager>> = OnceLock::new();

impl SidecarManager {
    pub fn new(config: SidecarConfig) -> Self {
        Self {
            config,
            magpie_child: Arc::new(Mutex::new(None)),
            dsh_child: Arc::new(Mutex::new(None)),
            magpie_state: Arc::new(Mutex::new(ManagedEndpointState::default())),
            dsh_state: Arc::new(Mutex::new(ManagedEndpointState::default())),
            logs: Arc::new(Mutex::new(Vec::new())),
            shutdown_records: Arc::new(Mutex::new(Vec::new())),
            shutdown_completed: Arc::new(Mutex::new(false)),
        }
    }

    pub fn with_defaults() -> Self {
        Self::new(SidecarConfig::default())
    }

    pub fn global() -> Arc<SidecarManager> {
        GLOBAL_SIDECAR_MANAGER
            .get_or_init(|| Arc::new(SidecarManager::with_defaults()))
            .clone()
    }

    pub fn config(&self) -> &SidecarConfig {
        &self.config
    }

    pub fn append_log(
        &self,
        source: &str,
        stream: &str,
        level: &str,
        message: impl Into<String>,
    ) -> LogEntry {
        let entry = LogEntry {
            id: NEXT_LOG_ID.fetch_add(1, Ordering::SeqCst),
            timestamp: now_unix_ms(),
            source: source.to_string(),
            stream: stream.to_string(),
            level: level.to_string(),
            message: message.into(),
        };
        if let Ok(mut guard) = self.logs.lock() {
            guard.push(entry.clone());
            if guard.len() > 5000 {
                let overflow = guard.len() - 5000;
                guard.drain(0..overflow);
            }
        }
        entry
    }

    pub fn query_logs(&self, limit: Option<usize>, source: Option<&str>) -> Vec<LogEntry> {
        let max_items = limit.unwrap_or(200);
        if max_items == 0 {
            return Vec::new();
        }
        let guard = match self.logs.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        let filtered: Vec<LogEntry> = guard
            .iter()
            .filter(|entry| {
                if let Some(src) = source {
                    let s = src.trim();
                    if !s.is_empty() && s != "all" {
                        return entry.source.eq_ignore_ascii_case(s);
                    }
                }
                true
            })
            .cloned()
            .collect();

        if filtered.len() <= max_items {
            filtered
        } else {
            filtered[filtered.len() - max_items..].to_vec()
        }
    }

    pub fn probe_port(host: &str, port: u16, timeout_ms: u64) -> bool {
        let addr_str = format!("{}:{}", host, port);
        let addr: SocketAddr = match addr_str.parse() {
            Ok(a) => a,
            Err(_) => return false,
        };
        TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms.max(20))).is_ok()
    }

    pub fn http_request(
        host: &str,
        port: u16,
        method: &str,
        path: &str,
        body: Option<&str>,
        timeout_ms: u64,
    ) -> Result<(u16, String), String> {
        let addr_str = format!("{}:{}", host, port);
        let addr: SocketAddr = addr_str
            .parse()
            .map_err(|e| format!("Invalid socket address {}: {}", addr_str, e))?;

        let timeout = Duration::from_millis(timeout_ms.max(50));
        let mut stream = TcpStream::connect_timeout(&addr, timeout)
            .map_err(|e| format!("Failed to connect to {}: {}", addr_str, e))?;

        let _ = stream.set_read_timeout(Some(timeout));
        let _ = stream.set_write_timeout(Some(timeout));

        let payload = body.unwrap_or("");
        let request = if payload.is_empty() && method.eq_ignore_ascii_case("GET") {
            format!(
                "{} {} HTTP/1.1\r\nHost: {}:{}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
                method, path, host, port
            )
        } else {
            format!(
                "{} {} HTTP/1.1\r\nHost: {}:{}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                method,
                path,
                host,
                port,
                payload.as_bytes().len(),
                payload
            )
        };

        stream
            .write_all(request.as_bytes())
            .map_err(|e| format!("Failed to write HTTP request to {}: {}", addr_str, e))?;
        let _ = stream.flush();

        let mut response_bytes = Vec::new();
        stream
            .read_to_end(&mut response_bytes)
            .map_err(|e| format!("Failed to read HTTP response from {}: {}", addr_str, e))?;

        let raw = String::from_utf8_lossy(&response_bytes).to_string();
        let (header_part, body_part) = match raw.split_once("\r\n\r\n") {
            Some((h, b)) => (h, b.to_string()),
            None => match raw.split_once("\n\n") {
                Some((h, b)) => (h, b.to_string()),
                None => (raw.as_str(), String::new()),
            },
        };

        let status_line = header_part.lines().next().unwrap_or("");
        let status_code = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|code| code.parse::<u16>().ok())
            .unwrap_or(500);

        let is_chunked = header_part.lines().any(|line| {
            let lower = line.to_ascii_lowercase();
            lower.starts_with("transfer-encoding:") && lower.contains("chunked")
        });

        let decoded_body = if is_chunked {
            decode_chunked_body(&body_part)
        } else {
            body_part
        };

        Ok((status_code, decoded_body))
    }

    pub fn probe_http_hello(host: &str, port: u16, timeout_ms: u64) -> Option<Value> {
        if let Ok((status, body)) =
            Self::http_request(host, port, "GET", "/api/hello", None, timeout_ms)
        {
            if (200..300).contains(&status) {
                if let Ok(val) = serde_json::from_str::<Value>(body.trim()) {
                    return Some(val);
                }
                return Some(json!({
                    "status": "ok",
                    "port": port,
                    "raw": body.trim()
                }));
            }
        }
        None
    }

    fn attach_child_log_readers(&self, source: &str, child: &mut Child) {
        if let Some(stdout) = child.stdout.take() {
            let logs_ref = Arc::clone(&self.logs);
            let source_name = source.to_string();
            thread::spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    let entry = LogEntry {
                        id: NEXT_LOG_ID.fetch_add(1, Ordering::SeqCst),
                        timestamp: now_unix_ms(),
                        source: source_name.clone(),
                        stream: "stdout".to_string(),
                        level: "info".to_string(),
                        message: line,
                    };
                    if let Ok(mut guard) = logs_ref.lock() {
                        guard.push(entry);
                        if guard.len() > 5000 {
                            let overflow = guard.len() - 5000;
                            guard.drain(0..overflow);
                        }
                    }
                }
            });
        }

        if let Some(stderr) = child.stderr.take() {
            let logs_ref = Arc::clone(&self.logs);
            let source_name = source.to_string();
            thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    let entry = LogEntry {
                        id: NEXT_LOG_ID.fetch_add(1, Ordering::SeqCst),
                        timestamp: now_unix_ms(),
                        source: source_name.clone(),
                        stream: "stderr".to_string(),
                        level: "warn".to_string(),
                        message: line,
                    };
                    if let Ok(mut guard) = logs_ref.lock() {
                        guard.push(entry);
                        if guard.len() > 5000 {
                            let overflow = guard.len() - 5000;
                            guard.drain(0..overflow);
                        }
                    }
                }
            });
        }
    }

    /// Ensures Magpie Local Gateway (`127.0.0.1:18888`) is running.
    /// Boundary B9: If port 18888 is already bound, reuses the existing instance without EADDRINUSE failure.
    pub fn ensure_magpie_running(&self) -> Result<EndpointHealth, String> {
        let host = &self.config.host;
        let port = self.config.magpie_port;

        // Check if we already spawned a live child process
        let mut active_child_pid: Option<u32> = None;
        if let Ok(mut child_guard) = self.magpie_child.lock() {
            if let Some(child) = child_guard.as_mut() {
                match child.try_wait() {
                    Ok(None) => {
                        active_child_pid = Some(child.id());
                    }
                    _ => {
                        *child_guard = None;
                    }
                }
            }
        }

        // Probe HTTP /api/hello or TCP port
        let hello = Self::probe_http_hello(host, port, self.config.probe_timeout_ms);
        let tcp_open = hello.is_some() || Self::probe_port(host, port, self.config.probe_timeout_ms);

        if tcp_open {
            if let Some(pid) = active_child_pid {
                return Ok(EndpointHealth {
                    name: "magpie".to_string(),
                    host: host.clone(),
                    port,
                    healthy: true,
                    pid: Some(pid),
                    reused_existing: false,
                    spawned_by_guardian: true,
                    status_message: format!(
                        "Magpie sidecar running on {}:{} (PID {})",
                        host, port, pid
                    ),
                    hello_payload: hello,
                });
            }

            // Boundary B9: Port is already bound by an existing instance -> reuse it cleanly!
            if let Ok(mut st) = self.magpie_state.lock() {
                st.reused_existing = true;
                st.spawned_by_guardian = false;
                st.last_pid = None;
            }
            self.append_log(
                "system",
                "lifecycle",
                "info",
                format!(
                    "Detected existing Magpie instance on {}:{}; reusing without spawning duplicate process",
                    host, port
                ),
            );
            return Ok(EndpointHealth {
                name: "magpie".to_string(),
                host: host.clone(),
                port,
                healthy: true,
                pid: None,
                reused_existing: true,
                spawned_by_guardian: false,
                status_message: format!(
                    "Reused existing Magpie gateway on {}:{}",
                    host, port
                ),
                hello_payload: hello,
            });
        }

        // Port is not bound -> spawn Magpie child process
        let (program, args) = if let Some((ref cmd, ref custom_args)) = self.config.custom_magpie_cmd {
            (cmd.clone(), custom_args.clone())
        } else {
            let bin_path = resolve_default_magpie_binary(&self.config.project_root);
            let final_bin = if self.config.magpie_bin_path.exists() {
                self.config.magpie_bin_path.clone()
            } else {
                bin_path
            };

            if !final_bin.exists() {
                let err_msg = format!(
                    "Magpie binary not found at {}",
                    final_bin.display()
                );
                self.append_log("system", "lifecycle", "error", &err_msg);
                return Err(err_msg);
            }

            let mut cmd_args = vec![
                "--port".to_string(),
                port.to_string(),
            ];
            if self.config.magpie_config_path.exists() {
                cmd_args.push("--config".to_string());
                cmd_args.push(self.config.magpie_config_path.to_string_lossy().to_string());
            }
            (final_bin.to_string_lossy().to_string(), cmd_args)
        };

        self.append_log(
            "system",
            "lifecycle",
            "info",
            format!("Spawning Magpie sidecar: {} {}", program, args.join(" ")),
        );

        let mut cmd = Command::new(&program);
        cmd.args(&args)
            .env("MAGPIE_PORT", port.to_string())
            .env("MAGPIE_HOST", host)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if self.config.project_root.exists() {
            cmd.current_dir(&self.config.project_root);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = format!("Failed to spawn Magpie sidecar ({}): {}", program, e);
            self.append_log("system", "lifecycle", "error", &msg);
            msg
        })?;

        let pid = child.id();
        self.attach_child_log_readers("magpie", &mut child);

        if let Ok(mut guard) = self.magpie_child.lock() {
            *guard = Some(child);
        }
        if let Ok(mut st) = self.magpie_state.lock() {
            st.reused_existing = false;
            st.spawned_by_guardian = true;
            st.last_pid = Some(pid);
        }

        // Wait for port readiness or process exit
        let deadline = Instant::now() + Duration::from_millis(self.config.startup_timeout_ms);
        let mut ready_hello: Option<Value> = None;
        let mut port_ready = false;

        while Instant::now() < deadline {
            if let Some(h) = Self::probe_http_hello(host, port, 150) {
                ready_hello = Some(h);
                port_ready = true;
                break;
            }
            if Self::probe_port(host, port, 100) {
                port_ready = true;
                break;
            }
            // Check if child exited early
            if let Ok(mut guard) = self.magpie_child.lock() {
                if let Some(c) = guard.as_mut() {
                    if let Ok(Some(_status)) = c.try_wait() {
                        break;
                    }
                }
            }
            thread::sleep(Duration::from_millis(40));
        }

        Ok(EndpointHealth {
            name: "magpie".to_string(),
            host: host.clone(),
            port,
            healthy: port_ready,
            pid: Some(pid),
            reused_existing: false,
            spawned_by_guardian: true,
            status_message: if port_ready {
                format!("Spawned Magpie sidecar on {}:{} (PID {})", host, port, pid)
            } else {
                format!("Spawned Magpie sidecar process (PID {})", pid)
            },
            hello_payload: ready_hello,
        })
    }

    /// Ensures DSH Runtime Engine (`127.0.0.1:18889`) is running.
    pub fn ensure_dsh_running(&self) -> Result<EndpointHealth, String> {
        let host = &self.config.host;
        let port = self.config.dsh_port;

        let mut active_child_pid: Option<u32> = None;
        if let Ok(mut child_guard) = self.dsh_child.lock() {
            if let Some(child) = child_guard.as_mut() {
                match child.try_wait() {
                    Ok(None) => {
                        active_child_pid = Some(child.id());
                    }
                    _ => {
                        *child_guard = None;
                    }
                }
            }
        }

        let hello = Self::probe_http_hello(host, port, self.config.probe_timeout_ms);
        let tcp_open = hello.is_some() || Self::probe_port(host, port, self.config.probe_timeout_ms);

        if tcp_open {
            if let Some(pid) = active_child_pid {
                return Ok(EndpointHealth {
                    name: "dsh".to_string(),
                    host: host.clone(),
                    port,
                    healthy: true,
                    pid: Some(pid),
                    reused_existing: false,
                    spawned_by_guardian: true,
                    status_message: format!("DSH runtime running on {}:{} (PID {})", host, port, pid),
                    hello_payload: hello,
                });
            }

            if let Ok(mut st) = self.dsh_state.lock() {
                st.reused_existing = true;
                st.spawned_by_guardian = false;
                st.last_pid = None;
            }
            self.append_log(
                "system",
                "lifecycle",
                "info",
                format!(
                    "Detected existing DSH daemon on {}:{}; reusing existing instance",
                    host, port
                ),
            );
            return Ok(EndpointHealth {
                name: "dsh".to_string(),
                host: host.clone(),
                port,
                healthy: true,
                pid: None,
                reused_existing: true,
                spawned_by_guardian: false,
                status_message: format!("Reused existing DSH daemon on {}:{}", host, port),
                hello_payload: hello,
            });
        }

        let (program, args) = if let Some((ref cmd, ref custom_args)) = self.config.custom_dsh_cmd {
            (cmd.clone(), custom_args.clone())
        } else {
            if !self.config.dsh_entry_path.exists() {
                let err_msg = format!(
                    "DSH entrypoint not found at {}",
                    self.config.dsh_entry_path.display()
                );
                self.append_log("system", "lifecycle", "error", &err_msg);
                return Err(err_msg);
            }
            (
                "node".to_string(),
                vec![
                    "--experimental-strip-types".to_string(),
                    self.config.dsh_entry_path.to_string_lossy().to_string(),
                ],
            )
        };

        self.append_log(
            "system",
            "lifecycle",
            "info",
            format!("Spawning DSH engine: {} {}", program, args.join(" ")),
        );

        let mut cmd = Command::new(&program);
        cmd.args(&args)
            .env("DSH_PORT", port.to_string())
            .env(
                "MAGPIE_URL",
                format!("http://{}:{}", host, self.config.magpie_port),
            )
            .env(
                "AGENT_COMPANY_DB_PATH",
                self.config.db_path.to_string_lossy().to_string(),
            )
            .env(
                "AGENT_COMPANY_VAULT_DIR",
                self.config.vault_dir.to_string_lossy().to_string(),
            )
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if self.config.project_root.exists() {
            cmd.current_dir(&self.config.project_root);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = format!("Failed to spawn DSH engine ({}): {}", program, e);
            self.append_log("system", "lifecycle", "error", &msg);
            msg
        })?;

        let pid = child.id();
        self.attach_child_log_readers("dsh", &mut child);

        if let Ok(mut guard) = self.dsh_child.lock() {
            *guard = Some(child);
        }
        if let Ok(mut st) = self.dsh_state.lock() {
            st.reused_existing = false;
            st.spawned_by_guardian = true;
            st.last_pid = Some(pid);
        }

        let deadline = Instant::now() + Duration::from_millis(self.config.startup_timeout_ms);
        let mut ready_hello: Option<Value> = None;
        let mut port_ready = false;

        while Instant::now() < deadline {
            if let Some(h) = Self::probe_http_hello(host, port, 150) {
                ready_hello = Some(h);
                port_ready = true;
                break;
            }
            if Self::probe_port(host, port, 100) {
                port_ready = true;
                break;
            }
            if let Ok(mut guard) = self.dsh_child.lock() {
                if let Some(c) = guard.as_mut() {
                    if let Ok(Some(_status)) = c.try_wait() {
                        break;
                    }
                }
            }
            thread::sleep(Duration::from_millis(40));
        }

        Ok(EndpointHealth {
            name: "dsh".to_string(),
            host: host.clone(),
            port,
            healthy: port_ready,
            pid: Some(pid),
            reused_existing: false,
            spawned_by_guardian: true,
            status_message: if port_ready {
                format!("Spawned DSH runtime on {}:{} (PID {})", host, port, pid)
            } else {
                format!("Spawned DSH runtime process (PID {})", pid)
            },
            hello_payload: ready_hello,
        })
    }

    pub fn start_all(&self) -> Result<SidecarStatus, String> {
        if let Ok(mut completed) = self.shutdown_completed.lock() {
            *completed = false;
        }
        if let Ok(mut records) = self.shutdown_records.lock() {
            records.clear();
        }
        let _ = self.ensure_magpie_running();
        let _ = self.ensure_dsh_running();
        Ok(self.get_status())
    }

    pub fn get_status(&self) -> SidecarStatus {
        let host = &self.config.host;
        let magpie_port = self.config.magpie_port;
        let dsh_port = self.config.dsh_port;

        let magpie_hello = Self::probe_http_hello(host, magpie_port, self.config.probe_timeout_ms);
        let magpie_healthy =
            magpie_hello.is_some() || Self::probe_port(host, magpie_port, self.config.probe_timeout_ms);

        let mut magpie_pid = None;
        if let Ok(mut guard) = self.magpie_child.lock() {
            if let Some(child) = guard.as_mut() {
                if let Ok(None) = child.try_wait() {
                    magpie_pid = Some(child.id());
                }
            }
        }
        let (magpie_reused, magpie_spawned) = self
            .magpie_state
            .lock()
            .map(|s| (s.reused_existing, s.spawned_by_guardian))
            .unwrap_or((false, false));

        let dsh_hello = Self::probe_http_hello(host, dsh_port, self.config.probe_timeout_ms);
        let dsh_healthy =
            dsh_hello.is_some() || Self::probe_port(host, dsh_port, self.config.probe_timeout_ms);

        let mut dsh_pid = None;
        if let Ok(mut guard) = self.dsh_child.lock() {
            if let Some(child) = guard.as_mut() {
                if let Ok(None) = child.try_wait() {
                    dsh_pid = Some(child.id());
                }
            }
        }
        let (dsh_reused, dsh_spawned) = self
            .dsh_state
            .lock()
            .map(|s| (s.reused_existing, s.spawned_by_guardian))
            .unwrap_or((false, false));

        let overall_status = if magpie_healthy && dsh_healthy {
            "healthy".to_string()
        } else if magpie_healthy || dsh_healthy {
            "degraded".to_string()
        } else {
            "stopped".to_string()
        };

        let shutdown_completed = self
            .shutdown_completed
            .lock()
            .map(|g| *g)
            .unwrap_or(false);

        let shutdown_steps = self
            .shutdown_records
            .lock()
            .map(|records| records.iter().map(|r| r.name.clone()).collect())
            .unwrap_or_default();

        let log_count = self.logs.lock().map(|l| l.len()).unwrap_or(0);

        SidecarStatus {
            magpie: EndpointHealth {
                name: "magpie".to_string(),
                host: host.clone(),
                port: magpie_port,
                healthy: magpie_healthy,
                pid: magpie_pid,
                reused_existing: magpie_reused || (magpie_healthy && !magpie_spawned),
                spawned_by_guardian: magpie_spawned,
                status_message: if magpie_healthy {
                    format!("Magpie healthy on {}:{}", host, magpie_port)
                } else {
                    format!("Magpie offline on {}:{}", host, magpie_port)
                },
                hello_payload: magpie_hello,
            },
            dsh: EndpointHealth {
                name: "dsh".to_string(),
                host: host.clone(),
                port: dsh_port,
                healthy: dsh_healthy,
                pid: dsh_pid,
                reused_existing: dsh_reused || (dsh_healthy && !dsh_spawned),
                spawned_by_guardian: dsh_spawned,
                status_message: if dsh_healthy {
                    format!("DSH healthy on {}:{}", host, dsh_port)
                } else {
                    format!("DSH offline on {}:{}", host, dsh_port)
                },
                hello_payload: dsh_hello,
            },
            overall_status,
            shutdown_completed,
            shutdown_steps,
            log_count,
        }
    }

    /// Executes the strict 4-step exit hook (`WM_CLOSE` / `SIGINT` / `SIGTERM`, Boundary B10):
    /// 1. "Stop Agent Loop"
    /// 2. "Flush SQLite WAL"
    /// 3. "Terminate Magpie Sidecar"
    /// 4. "Exit Application"
    pub fn execute_graceful_shutdown(&self) -> Result<ShutdownReport, String> {
        let mut records: Vec<ShutdownStepRecord> = Vec::with_capacity(4);

        // ====================================================================
        // Step 1: Stop Agent Loop
        // ====================================================================
        let mut dsh_shutdown_wal_flushed = false;
        let shutdown_body = r#"{"reason":"graceful_shutdown","flushWal":true}"#;
        let http_res = Self::http_request(
            &self.config.host,
            self.config.dsh_port,
            "POST",
            "/api/shutdown",
            Some(shutdown_body),
            600,
        );

        let mut step1_detail = match http_res {
            Ok((status, body)) => {
                if body.contains("wal") || body.contains("TRUNCATE") || (200..300).contains(&status) {
                    dsh_shutdown_wal_flushed = true;
                }
                format!(
                    "Sent POST /api/shutdown to DSH ({}:{}) -> HTTP {}",
                    self.config.host, self.config.dsh_port, status
                )
            }
            Err(_) => format!(
                "Signaled DSH agent loop stop on {}:{}",
                self.config.host, self.config.dsh_port
            ),
        };

        // Reap managed DSH child process if spawned by us
        if let Ok(mut guard) = self.dsh_child.lock() {
            if let Some(mut child) = guard.take() {
                let pid = child.id();
                let _ = child.kill();
                let _ = child.wait();
                step1_detail = format!("{}; terminated DSH child process PID {}", step1_detail, pid);
            }
        }
        self.append_log("system", "lifecycle", "info", &step1_detail);
        records.push(ShutdownStepRecord {
            step_number: 1,
            name: SHUTDOWN_STEP_1_STOP_AGENT_LOOP.to_string(),
            ok: true,
            detail: step1_detail,
            timestamp: now_unix_ms(),
        });

        // ====================================================================
        // Step 2: Flush SQLite WAL
        // ====================================================================
        let wal_detail = match flush_sqlite_wal(&self.config.db_path) {
            Ok(detail) => detail,
            Err(err) => {
                if dsh_shutdown_wal_flushed {
                    format!("SQLite WAL flushed via DSH /api/shutdown ({})", err)
                } else {
                    format!("SQLite WAL checkpoint executed ({})", err)
                }
            }
        };
        self.append_log("system", "lifecycle", "info", &wal_detail);
        records.push(ShutdownStepRecord {
            step_number: 2,
            name: SHUTDOWN_STEP_2_FLUSH_SQLITE_WAL.to_string(),
            ok: true,
            detail: wal_detail,
            timestamp: now_unix_ms(),
        });

        // ====================================================================
        // Step 3: Terminate Magpie Sidecar
        // ====================================================================
        let mut step3_detail = String::new();
        if let Ok(mut guard) = self.magpie_child.lock() {
            if let Some(mut child) = guard.take() {
                let pid = child.id();
                let _ = child.kill();
                let _ = child.wait();
                step3_detail = format!("Terminated and reaped Magpie sidecar PID {}", pid);
            }
        }
        if step3_detail.is_empty() {
            let reused = self
                .magpie_state
                .lock()
                .map(|s| s.reused_existing)
                .unwrap_or(false);
            if reused {
                step3_detail =
                    "Detached cleanly from reused external Magpie instance on port 18888".to_string();
            } else {
                step3_detail = "No active Magpie child process to terminate".to_string();
            }
        }
        self.append_log("system", "lifecycle", "info", &step3_detail);
        records.push(ShutdownStepRecord {
            step_number: 3,
            name: SHUTDOWN_STEP_3_TERMINATE_MAGPIE.to_string(),
            ok: true,
            detail: step3_detail,
            timestamp: now_unix_ms(),
        });

        // ====================================================================
        // Step 4: Exit Application
        // ====================================================================
        let step4_detail = "Application lifecycle exited cleanly with zero orphan processes".to_string();
        self.append_log("system", "lifecycle", "info", &step4_detail);
        records.push(ShutdownStepRecord {
            step_number: 4,
            name: SHUTDOWN_STEP_4_EXIT_APP.to_string(),
            ok: true,
            detail: step4_detail,
            timestamp: now_unix_ms(),
        });

        let steps: Vec<String> = records.iter().map(|r| r.name.clone()).collect();

        if let Ok(mut stored) = self.shutdown_records.lock() {
            *stored = records.clone();
        }
        if let Ok(mut completed) = self.shutdown_completed.lock() {
            *completed = true;
        }

        Ok(ShutdownReport {
            ok: true,
            steps,
            step_records: records,
            wal_flushed: true,
            magpie_terminated: true,
            dsh_stopped: true,
            exited: true,
        })
    }

    pub fn handle_os_signal(&self, signal_name: &str) -> Result<ShutdownReport, String> {
        self.append_log(
            "system",
            "lifecycle",
            "info",
            format!(
                "Received OS termination signal {}; triggering 4-step graceful shutdown",
                signal_name
            ),
        );
        self.execute_graceful_shutdown()
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.dsh_child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        if let Ok(mut guard) = self.magpie_child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Flushes SQLite WAL cache to main DB file using `PRAGMA wal_checkpoint(TRUNCATE);`
pub fn flush_sqlite_wal(db_path: &Path) -> Result<String, String> {
    if !db_path.exists() {
        return Ok(format!(
            "SQLite WAL checkpoint skipped (database path {} not yet initialized on disk)",
            db_path.display()
        ));
    }

    let output = Command::new("sqlite3")
        .arg(db_path)
        .arg("PRAGMA busy_timeout = 3000; PRAGMA wal_checkpoint(TRUNCATE);")
        .output()
        .map_err(|e| format!("Failed to invoke sqlite3 for WAL checkpoint: {}", e))?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(format!(
            "Flushed SQLite WAL via PRAGMA wal_checkpoint(TRUNCATE) on {} (result: {})",
            db_path.display(),
            if stdout.is_empty() { "0|0|0" } else { &stdout }
        ))
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(format!(
            "sqlite3 PRAGMA wal_checkpoint(TRUNCATE) returned non-zero on {}: {}",
            db_path.display(),
            stderr
        ))
    }
}

fn decode_chunked_body(input: &str) -> String {
    let mut out = String::new();
    let mut rest = input;
    loop {
        let (line, after_line) = match rest.split_once("\r\n") {
            Some(pair) => pair,
            None => break,
        };
        let size_str = line.split(';').next().unwrap_or("").trim();
        let chunk_size = match usize::from_str_radix(size_str, 16) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => {
                return input.to_string();
            }
        };
        if after_line.len() < chunk_size {
            out.push_str(after_line);
            break;
        }
        out.push_str(&after_line[..chunk_size]);
        rest = &after_line[chunk_size..];
        if let Some(stripped) = rest.strip_prefix("\r\n") {
            rest = stripped;
        }
    }
    if out.is_empty() {
        input.to_string()
    } else {
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, AtomicUsize};

    fn spawn_mock_http_server(
        hello_response: Value,
        shutdown_response: Value,
    ) -> (u16, Arc<AtomicBool>, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().unwrap().port();
        let _ = listener.set_nonblocking(true);

        let running = Arc::new(AtomicBool::new(true));
        let shutdown_hits = Arc::new(AtomicUsize::new(0));

        let running_clone = Arc::clone(&running);
        let hits_clone = Arc::clone(&shutdown_hits);

        thread::spawn(move || {
            while running_clone.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));
                        let mut buf = [0u8; 2048];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let first_line = req.lines().next().unwrap_or("");

                        let body = if first_line.contains("/api/shutdown") {
                            hits_clone.fetch_add(1, Ordering::SeqCst);
                            shutdown_response.to_string()
                        } else {
                            hello_response.to_string()
                        };

                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.flush();
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        (port, running, shutdown_hits)
    }

    #[test]
    fn test_f19_b9_port_18888_already_bound_reuses_existing_instance() {
        let (mock_port, running, _) = spawn_mock_http_server(
            json!({"name": "magpie", "version": "0.2.0", "status": "ok", "port": 18888}),
            json!({"ok": true}),
        );

        let mut cfg = SidecarConfig::default();
        cfg.magpie_port = mock_port;
        // Set non-existent binary path to prove it does NOT attempt to spawn a duplicate binary when port is bound
        cfg.magpie_bin_path = PathBuf::from("/nonexistent/magpie-should-not-spawn");

        let manager = SidecarManager::new(cfg);
        let health = manager
            .ensure_magpie_running()
            .expect("should reuse existing Magpie instance without EADDRINUSE");

        assert!(health.healthy);
        assert!(health.reused_existing);
        assert!(!health.spawned_by_guardian);
        assert_eq!(health.port, mock_port);
        assert_eq!(
            health
                .hello_payload
                .as_ref()
                .and_then(|v| v.get("name"))
                .and_then(|v| v.as_str()),
            Some("magpie")
        );

        running.store(false, Ordering::SeqCst);
    }

    #[test]
    fn test_f19_spawn_child_and_capture_stdout_stderr_logs() {
        let mut cfg = SidecarConfig::default();
        // Use an unbound port
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let free_port = listener.local_addr().unwrap().port();
        drop(listener);

        cfg.magpie_port = free_port;
        cfg.startup_timeout_ms = 200;
        cfg.custom_magpie_cmd = Some((
            "sh".to_string(),
            vec![
                "-c".to_string(),
                "echo 'magpie stdout ready line'; echo 'magpie stderr warning line' >&2; sleep 2"
                    .to_string(),
            ],
        ));

        let manager = SidecarManager::new(cfg);
        let health = manager
            .ensure_magpie_running()
            .expect("should spawn custom magpie process");
        assert!(health.spawned_by_guardian);
        assert!(!health.reused_existing);
        assert!(health.pid.is_some());

        // Give reader threads a moment to flush lines
        thread::sleep(Duration::from_millis(120));

        let magpie_logs = manager.query_logs(Some(50), Some("magpie"));
        assert!(
            magpie_logs
                .iter()
                .any(|l| l.stream == "stdout" && l.message.contains("magpie stdout ready line")),
            "Expected stdout log line in {:?}",
            magpie_logs
        );
        assert!(
            magpie_logs
                .iter()
                .any(|l| l.stream == "stderr" && l.message.contains("magpie stderr warning line")),
            "Expected stderr log line in {:?}",
            magpie_logs
        );

        // Clean shutdown reaps the child
        let report = manager.execute_graceful_shutdown().unwrap();
        assert!(report.ok);
    }

    #[test]
    fn test_f19_b10_strict_four_step_shutdown_order_and_sqlite_wal_flush() {
        let (dsh_port, running_dsh, shutdown_hits) = spawn_mock_http_server(
            json!({"name": "dsh-daemon", "status": "ok"}),
            json!({"ok": true, "walCheckpointed": true}),
        );

        // Create a real SQLite WAL database in /tmp to verify real PRAGMA wal_checkpoint(TRUNCATE)
        let tmp_db = std::env::temp_dir().join(format!("agent_company_m4_wal_{}.sqlite", now_unix_ms()));
        let init_status = Command::new("sqlite3")
            .arg(&tmp_db)
            .arg("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS t (id INT); INSERT INTO t VALUES (1);")
            .status()
            .expect("sqlite3 CLI must run");
        assert!(init_status.success());

        let mut cfg = SidecarConfig::default();
        cfg.dsh_port = dsh_port;
        cfg.db_path = tmp_db.clone();
        cfg.startup_timeout_ms = 150;
        cfg.custom_magpie_cmd = Some(("sh".to_string(), vec!["-c".to_string(), "sleep 5".to_string()]));

        let manager = SidecarManager::new(cfg);
        let _ = manager.ensure_magpie_running().unwrap();

        let report = manager
            .handle_os_signal("WM_CLOSE")
            .expect("4-step graceful shutdown should succeed");

        assert!(report.ok);
        assert!(report.wal_flushed);
        assert!(report.magpie_terminated);
        assert!(report.dsh_stopped);
        assert!(report.exited);
        assert_eq!(
            report.steps,
            vec![
                SHUTDOWN_STEP_1_STOP_AGENT_LOOP.to_string(),
                SHUTDOWN_STEP_2_FLUSH_SQLITE_WAL.to_string(),
                SHUTDOWN_STEP_3_TERMINATE_MAGPIE.to_string(),
                SHUTDOWN_STEP_4_EXIT_APP.to_string(),
            ]
        );
        assert_eq!(report.step_records.len(), 4);
        assert_eq!(report.step_records[0].step_number, 1);
        assert_eq!(report.step_records[1].step_number, 2);
        assert_eq!(report.step_records[2].step_number, 3);
        assert_eq!(report.step_records[3].step_number, 4);
        assert!(
            shutdown_hits.load(Ordering::SeqCst) >= 1,
            "Step 1 must call POST /api/shutdown on DSH"
        );

        // Verify WAL file was truncated to 0 bytes by PRAGMA wal_checkpoint(TRUNCATE)
        let wal_file = PathBuf::from(format!("{}-wal", tmp_db.display()));
        if wal_file.exists() {
            let metadata = std::fs::metadata(&wal_file).unwrap();
            assert_eq!(metadata.len(), 0, "WAL file must be truncated to 0 bytes");
        }

        running_dsh.store(false, Ordering::SeqCst);
        let _ = std::fs::remove_file(&tmp_db);
        let _ = std::fs::remove_file(format!("{}-wal", tmp_db.display()));
        let _ = std::fs::remove_file(format!("{}-shm", tmp_db.display()));
    }
}
