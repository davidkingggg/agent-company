use crate::sidecar::{LogEntry, ShutdownReport, SidecarManager, SidecarStatus};
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;

/// Validates a path string against empty input, null bytes, control chars, and shell injection tokens.
pub fn validate_safe_explorer_path(raw_path: &str) -> Result<&str, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    if trimmed.contains('\0') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Path contains forbidden control characters".to_string());
    }
    let forbidden_tokens = [";", "|", "&", "`", "$(", ">", "<"];
    for token in forbidden_tokens {
        if trimmed.contains(token) {
            return Err(format!(
                "Path rejected due to unsafe character or command injection sequence '{}'",
                token
            ));
        }
    }
    Ok(trimmed)
}

/// Opens a file or directory (such as a Git Worktree `.worktrees/ticket-xxx` or Obsidian Vault note)
/// in the native OS file manager (`explorer` on Windows, `xdg-open` on Linux, `open` on macOS).
pub fn open_in_explorer_with_mode(path: &str, dry_run: bool) -> Result<String, String> {
    let safe_str = validate_safe_explorer_path(path)?;
    let target_path = Path::new(safe_str);

    if !target_path.exists() {
        return Err(format!("Path does not exist: {}", safe_str));
    }

    let canonical = fs::canonicalize(target_path)
        .map_err(|e| format!("Failed to canonicalize path {}: {}", safe_str, e))?;

    let is_file = canonical.is_file();
    let dir_to_open = if is_file {
        canonical
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| canonical.clone())
    } else {
        canonical.clone()
    };

    let env_dry_run = env::var("AGENT_COMPANY_EXPLORER_DRY_RUN")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    let headless_linux = cfg!(target_os = "linux")
        && env::var("DISPLAY").unwrap_or_default().trim().is_empty()
        && env::var("WAYLAND_DISPLAY").unwrap_or_default().trim().is_empty();

    if dry_run || env_dry_run || headless_linux {
        return Ok(format!("Opened in file manager: {}", canonical.display()));
    }

    if cfg!(target_os = "windows") {
        let mut cmd = Command::new("explorer");
        if is_file {
            cmd.arg(format!("/select,{}", canonical.display()));
        } else {
            cmd.arg(&dir_to_open);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch Windows Explorer: {}", e))?;
    } else if cfg!(target_os = "macos") {
        let mut cmd = Command::new("open");
        if is_file {
            cmd.arg("-R").arg(&canonical);
        } else {
            cmd.arg(&dir_to_open);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch macOS Finder: {}", e))?;
    } else {
        Command::new("xdg-open")
            .arg(&dir_to_open)
            .spawn()
            .map_err(|e| format!("Failed to launch xdg-open: {}", e))?;
    }

    Ok(format!("Opened in file manager: {}", canonical.display()))
}

pub fn open_in_explorer(path: String) -> Result<String, String> {
    let result = open_in_explorer_with_mode(&path, false);
    if let Ok(ref msg) = result {
        SidecarManager::global().append_log("system", "lifecycle", "info", msg.clone());
    }
    result
}

pub fn query_logs_from(
    manager: &SidecarManager,
    limit: Option<usize>,
    source: Option<String>,
) -> Result<Vec<LogEntry>, String> {
    Ok(manager.query_logs(limit, source.as_deref()))
}

pub fn query_logs(limit: Option<usize>, source: Option<String>) -> Result<Vec<LogEntry>, String> {
    query_logs_from(&SidecarManager::global(), limit, source)
}

pub fn get_sidecar_status_from(manager: &SidecarManager) -> Result<SidecarStatus, String> {
    Ok(manager.get_status())
}

pub fn get_sidecar_status() -> Result<SidecarStatus, String> {
    get_sidecar_status_from(&SidecarManager::global())
}

pub fn graceful_shutdown_from(manager: &SidecarManager) -> Result<ShutdownReport, String> {
    manager.execute_graceful_shutdown()
}

pub fn graceful_shutdown() -> Result<ShutdownReport, String> {
    graceful_shutdown_from(&SidecarManager::global())
}

pub fn restart_sidecars_from(manager: &SidecarManager) -> Result<SidecarStatus, String> {
    let _ = manager.execute_graceful_shutdown()?;
    manager.start_all()
}

pub fn restart_sidecars() -> Result<SidecarStatus, String> {
    restart_sidecars_from(&SidecarManager::global())
}

// ============================================================================
// DSH Engine IPC Proxy Commands (127.0.0.1:18889)
// ============================================================================

fn dsh_json_request(
    manager: &SidecarManager,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<Value, String> {
    let cfg = manager.config();
    let payload_str = body.map(|b| b.to_string());
    let (status, resp_body) = SidecarManager::http_request(
        &cfg.host,
        cfg.dsh_port,
        method,
        path,
        payload_str.as_deref(),
        3000,
    )?;

    let parsed: Value = serde_json::from_str(resp_body.trim()).unwrap_or_else(|_| {
        json!({
            "status": status,
            "raw": resp_body.trim()
        })
    });

    if (200..300).contains(&status) {
        Ok(parsed)
    } else {
        Err(format!(
            "DSH HTTP {} on {} {}: {}",
            status, method, path, resp_body
        ))
    }
}

pub fn get_company_state_from(manager: &SidecarManager) -> Result<Value, String> {
    dsh_json_request(manager, "GET", "/api/state", None)
}

pub fn get_company_state() -> Result<Value, String> {
    get_company_state_from(&SidecarManager::global())
}

pub fn dispatch_task_from(manager: &SidecarManager, payload: Value) -> Result<Value, String> {
    if !payload.is_object() {
        return Err("dispatch_task payload must be a JSON object".to_string());
    }
    dsh_json_request(manager, "POST", "/api/tasks/dispatch", Some(&payload))
}

pub fn dispatch_task(payload: Value) -> Result<Value, String> {
    dispatch_task_from(&SidecarManager::global(), payload)
}

pub fn recover_batch_from(
    manager: &SidecarManager,
    batch_id: &str,
    action: &str,
) -> Result<Value, String> {
    let trimmed_id = batch_id.trim();
    if trimmed_id.is_empty() {
        return Err("batch_id cannot be empty".to_string());
    }
    if action != "resume" && action != "abandon" {
        return Err(format!(
            "Invalid recovery action '{}': expected 'resume' or 'abandon'",
            action
        ));
    }
    let path = format!("/api/batches/{}/recover", trimmed_id);
    let body = json!({ "action": action });
    dsh_json_request(manager, "POST", &path, Some(&body))
}

pub fn recover_batch(batch_id: String, action: String) -> Result<Value, String> {
    recover_batch_from(&SidecarManager::global(), &batch_id, &action)
}

pub fn decide_attention_from(
    manager: &SidecarManager,
    attention_id: &str,
    action: &str,
    modified_command: Option<String>,
) -> Result<Value, String> {
    let trimmed_id = attention_id.trim();
    if trimmed_id.is_empty() {
        return Err("attention_id cannot be empty".to_string());
    }
    if action != "approve" && action != "modify" && action != "reject" {
        return Err(format!(
            "Invalid attention decision action '{}': expected 'approve', 'modify', or 'reject'",
            action
        ));
    }
    if action == "modify" && modified_command.as_deref().unwrap_or("").trim().is_empty() {
        return Err("modified_command is required when action is 'modify'".to_string());
    }
    let path = format!("/api/attention/{}/decide", trimmed_id);
    let body = json!({
        "action": action,
        "modifiedCommand": modified_command
    });
    dsh_json_request(manager, "POST", &path, Some(&body))
}

pub fn decide_attention(
    attention_id: String,
    action: String,
    modified_command: Option<String>,
) -> Result<Value, String> {
    decide_attention_from(
        &SidecarManager::global(),
        &attention_id,
        &action,
        modified_command,
    )
}

pub fn intervene_dm_from(
    manager: &SidecarManager,
    dm_session_id: &str,
    message: &str,
) -> Result<Value, String> {
    let trimmed_id = dm_session_id.trim();
    if trimmed_id.is_empty() {
        return Err("dm_session_id cannot be empty".to_string());
    }
    if message.trim().is_empty() {
        return Err("Intervention message cannot be empty".to_string());
    }
    let path = format!("/api/dm/{}/intervene", trimmed_id);
    let body = json!({ "message": message });
    dsh_json_request(manager, "POST", &path, Some(&body))
}

pub fn intervene_dm(dm_session_id: String, message: String) -> Result<Value, String> {
    intervene_dm_from(&SidecarManager::global(), &dm_session_id, &message)
}

pub fn save_employee_from(manager: &SidecarManager, employee: Value) -> Result<Value, String> {
    if !employee.is_object() {
        return Err("employee payload must be a JSON object".to_string());
    }
    dsh_json_request(manager, "POST", "/api/employees", Some(&employee))
}

pub fn save_employee(employee: Value) -> Result<Value, String> {
    save_employee_from(&SidecarManager::global(), employee)
}

pub fn search_memory_from(
    manager: &SidecarManager,
    query: &str,
    project_id: Option<&str>,
) -> Result<Value, String> {
    let encoded_q = url_encode(query.trim());
    let path = match project_id {
        Some(pid) if !pid.trim().is_empty() => {
            format!("/api/memory/search?q={}&projectId={}", encoded_q, url_encode(pid.trim()))
        }
        _ => format!("/api/memory/search?q={}", encoded_q),
    };
    dsh_json_request(manager, "GET", &path, None)
}

pub fn search_memory(query: String, project_id: Option<String>) -> Result<Value, String> {
    search_memory_from(&SidecarManager::global(), &query, project_id.as_deref())
}

pub fn edit_vault_note_from(manager: &SidecarManager, payload: Value) -> Result<Value, String> {
    if !payload.is_object() {
        return Err("edit_vault_note payload must be a JSON object".to_string());
    }
    dsh_json_request(manager, "POST", "/api/vault/edit", Some(&payload))
}

pub fn edit_vault_note(payload: Value) -> Result<Value, String> {
    edit_vault_note_from(&SidecarManager::global(), payload)
}

fn url_encode(input: &str) -> String {
    let mut encoded = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(*byte as char);
            }
            b' ' => encoded.push_str("%20"),
            _ => encoded.push_str(&format!("%{:02X}", byte)),
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::SidecarConfig;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn test_f20_open_in_explorer_validates_existing_and_rejects_missing_or_injected_paths() {
        // 1. Existing directory succeeds
        let temp_dir = std::env::temp_dir();
        let res = open_in_explorer_with_mode(&temp_dir.to_string_lossy(), true);
        assert!(res.is_ok(), "Expected existing temp_dir to succeed: {:?}", res);
        assert!(res.unwrap().contains("Opened in file manager:"));

        // 2. Empty path rejected
        assert!(open_in_explorer_with_mode("   ", true).is_err());

        // 3. Non-existent path rejected
        let missing = open_in_explorer_with_mode("/tmp/definitely_missing_worktree_xyz_99999", true);
        assert!(missing.is_err());
        assert!(missing.unwrap_err().contains("Path does not exist"));

        // 4. Command injection sequences rejected
        let injected = open_in_explorer_with_mode("/tmp; rm -rf /", true);
        assert!(injected.is_err());
        assert!(injected.unwrap_err().contains("unsafe character"));

        let subshell = open_in_explorer_with_mode("/tmp/$(whoami)", true);
        assert!(subshell.is_err());
    }

    #[test]
    fn test_f20_query_logs_filtering_and_limit() {
        let manager = SidecarManager::new(SidecarConfig::default());
        manager.append_log("magpie", "stdout", "info", "magpie line 1");
        manager.append_log("dsh", "stdout", "info", "dsh line 1");
        manager.append_log("magpie", "stderr", "warn", "magpie line 2");
        manager.append_log("system", "lifecycle", "info", "system line 1");

        let only_magpie = query_logs_from(&manager, Some(10), Some("magpie".to_string())).unwrap();
        assert_eq!(only_magpie.len(), 2);
        assert!(only_magpie.iter().all(|l| l.source == "magpie"));

        let limited = query_logs_from(&manager, Some(2), None).unwrap();
        assert_eq!(limited.len(), 2);
        assert_eq!(limited[1].message, "system line 1");
    }

    #[test]
    fn test_f20_dsh_ipc_proxy_commands_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let _ = listener.set_nonblocking(true);
        let running = Arc::new(AtomicBool::new(true));
        let running_clone = Arc::clone(&running);

        thread::spawn(move || {
            while running_clone.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));
                        let mut buf = [0u8; 4096];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let first_line = req.lines().next().unwrap_or("");
                        let path = first_line.split_whitespace().nth(1).unwrap_or("/");

                        let body = json!({
                            "ok": true,
                            "mirroredPath": path
                        })
                        .to_string();

                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(resp.as_bytes());
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        let mut cfg = SidecarConfig::default();
        cfg.dsh_port = port;
        let manager = SidecarManager::new(cfg);

        let st = get_company_state_from(&manager).unwrap();
        assert_eq!(st["mirroredPath"], "/api/state");

        let disp = dispatch_task_from(
            &manager,
            json!({"projectId": "p1", "roomId": "main", "goal": "test"}),
        )
        .unwrap();
        assert_eq!(disp["mirroredPath"], "/api/tasks/dispatch");

        let rec = recover_batch_from(&manager, "B04", "resume").unwrap();
        assert_eq!(rec["mirroredPath"], "/api/batches/B04/recover");
        assert!(recover_batch_from(&manager, "B04", "invalid_action").is_err());

        let att = decide_attention_from(&manager, "att-1", "modify", Some("git status".to_string())).unwrap();
        assert_eq!(att["mirroredPath"], "/api/attention/att-1/decide");
        assert!(decide_attention_from(&manager, "att-1", "modify", None).is_err());

        let dm = intervene_dm_from(&manager, "dm-1", "Use JWT RS256").unwrap();
        assert_eq!(dm["mirroredPath"], "/api/dm/dm-1/intervene");

        let mem = search_memory_from(&manager, "API规范", Some("proj-1")).unwrap();
        assert!(mem["mirroredPath"]
            .as_str()
            .unwrap()
            .starts_with("/api/memory/search?q="));

        running.store(false, Ordering::SeqCst);
    }
}
