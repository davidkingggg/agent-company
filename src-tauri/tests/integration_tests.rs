use agent_company_tauri::commands::{
    decide_attention_from, dispatch_task_from, edit_vault_note_from, get_company_state_from,
    get_sidecar_status_from, graceful_shutdown_from, intervene_dm_from, open_in_explorer_with_mode,
    query_logs_from, recover_batch_from, restart_sidecars_from, save_employee_from,
    search_memory_from,
};
use agent_company_tauri::sidecar::{
    now_unix_ms, SidecarConfig, SidecarManager, SHUTDOWN_STEP_1_STOP_AGENT_LOOP,
    SHUTDOWN_STEP_2_FLUSH_SQLITE_WAL, SHUTDOWN_STEP_3_TERMINATE_MAGPIE, SHUTDOWN_STEP_4_EXIT_APP,
};
use agent_company_tauri::{
    build_tray_menu, default_global_shortcuts, handle_global_shortcut_event,
    handle_tray_menu_event, load_tauri_conf, APP_IDENTIFIER, APP_WINDOW_TITLE,
    DEFAULT_WINDOW_HEIGHT, DEFAULT_WINDOW_WIDTH,
};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

fn start_ephemeral_server(
    hello_json: Value,
    state_json: Value,
) -> (u16, Arc<AtomicBool>, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
    let port = listener.local_addr().unwrap().port();
    let _ = listener.set_nonblocking(true);

    let running = Arc::new(AtomicBool::new(true));
    let shutdown_count = Arc::new(AtomicUsize::new(0));

    let running_clone = Arc::clone(&running);
    let shutdown_clone = Arc::clone(&shutdown_count);

    thread::spawn(move || {
        while running_clone.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let path = first_line.split_whitespace().nth(1).unwrap_or("/");

                    let body = if path == "/api/hello" {
                        hello_json.to_string()
                    } else if path == "/api/shutdown" {
                        shutdown_clone.fetch_add(1, Ordering::SeqCst);
                        json!({"ok": true, "walFlushed": true}).to_string()
                    } else if path == "/api/state" {
                        state_json.to_string()
                    } else {
                        json!({"ok": true, "path": path}).to_string()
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

    (port, running, shutdown_count)
}

#[test]
fn integration_f18_desktop_window_tray_and_shortcuts_contract() {
    let conf = load_tauri_conf(None).expect("load tauri.conf.json");
    assert_eq!(conf.identifier, APP_IDENTIFIER);
    assert_eq!(conf.main_window.title, APP_WINDOW_TITLE);
    assert_eq!(conf.main_window.width, DEFAULT_WINDOW_WIDTH);
    assert_eq!(conf.main_window.height, DEFAULT_WINDOW_HEIGHT);
    assert_eq!(conf.tray_icon.id, "main-tray");

    let tray_items = build_tray_menu();
    assert_eq!(tray_items.len(), 5);

    let shortcuts = default_global_shortcuts();
    assert_eq!(shortcuts.len(), 2);

    let manager = SidecarManager::new(SidecarConfig::default());
    let vault_res = handle_tray_menu_event(&manager, "open_vault").expect("open_vault tray item");
    assert_eq!(vault_res["action"], "open_vault");

    let sc_res = handle_global_shortcut_event(&manager, "Alt+Space").expect("Alt+Space shortcut");
    assert_eq!(sc_res["actionId"], "quick_dispatch_input");
}

#[test]
fn integration_f19_b9_and_b10_full_sidecar_lifecycle_and_wal_checkpoint() {
    let (magpie_port, magpie_running, _) = start_ephemeral_server(
        json!({"name": "magpie", "version": "0.2.0", "status": "ok", "port": 18888}),
        json!({}),
    );
    let (dsh_port, dsh_running, shutdown_hits) = start_ephemeral_server(
        json!({"name": "dsh-daemon", "status": "ok", "port": 18889}),
        json!({"activeProjectId": "procurement-refactor", "employees": []}),
    );

    let tmp_db = std::env::temp_dir().join(format!(
        "agent_company_integration_wal_{}.sqlite",
        now_unix_ms()
    ));
    let status = Command::new("sqlite3")
        .arg(&tmp_db)
        .arg("PRAGMA journal_mode=WAL; CREATE TABLE tickets (id TEXT PRIMARY KEY); INSERT INTO tickets VALUES ('tk-101');")
        .status()
        .expect("sqlite3 must initialize WAL DB");
    assert!(status.success());

    let mut cfg = SidecarConfig::default();
    cfg.magpie_port = magpie_port;
    cfg.dsh_port = dsh_port;
    cfg.db_path = tmp_db.clone();

    let manager = SidecarManager::new(cfg);

    // 1. Start all: both ports are already bound, so B9 must reuse existing instances cleanly
    let sidecar_status = manager.start_all().expect("start_all should succeed");
    assert_eq!(sidecar_status.overall_status, "healthy");
    assert!(sidecar_status.magpie.healthy);
    assert!(sidecar_status.magpie.reused_existing);
    assert!(!sidecar_status.magpie.spawned_by_guardian);
    assert!(sidecar_status.dsh.healthy);
    assert!(sidecar_status.dsh.reused_existing);

    // 2. Verify DSH IPC proxy commands against live ephemeral server
    let state = get_company_state_from(&manager).expect("get_company_state");
    assert_eq!(state["activeProjectId"], "procurement-refactor");

    let emp = save_employee_from(
        &manager,
        json!({"id": "emp-sec", "name": "陈安全", "role": "安全工程师", "modelTier": "reasoning"}),
    )
    .expect("save_employee");
    assert_eq!(emp["path"], "/api/employees");

    let edit = edit_vault_note_from(
        &manager,
        json!({"projectId": "procurement-refactor", "section": "项目背景", "content": "更新架构"}),
    )
    .expect("edit_vault_note");
    assert_eq!(edit["path"], "/api/vault/edit");

    let decide = decide_attention_from(&manager, "att-100", "approve", None).expect("decide");
    assert_eq!(decide["path"], "/api/attention/att-100/decide");

    let dm = intervene_dm_from(&manager, "dm-200", "统一使用 UTC 时间戳").expect("intervene");
    assert_eq!(dm["path"], "/api/dm/dm-200/intervene");

    let rec = recover_batch_from(&manager, "B04", "resume").expect("recover");
    assert_eq!(rec["path"], "/api/batches/B04/recover");

    let disp = dispatch_task_from(
        &manager,
        json!({"projectId": "procurement-refactor", "roomId": "main", "goal": "实现鉴权"}),
    )
    .expect("dispatch");
    assert_eq!(disp["path"], "/api/tasks/dispatch");

    let mem = search_memory_from(&manager, "鉴权规范", Some("procurement-refactor")).expect("search");
    assert!(mem["path"].as_str().unwrap().starts_with("/api/memory/search"));

    // 3. Trigger B10 4-step graceful shutdown
    let report = graceful_shutdown_from(&manager).expect("graceful_shutdown");
    assert!(report.ok);
    assert_eq!(
        report.steps,
        vec![
            SHUTDOWN_STEP_1_STOP_AGENT_LOOP.to_string(),
            SHUTDOWN_STEP_2_FLUSH_SQLITE_WAL.to_string(),
            SHUTDOWN_STEP_3_TERMINATE_MAGPIE.to_string(),
            SHUTDOWN_STEP_4_EXIT_APP.to_string(),
        ]
    );
    assert!(shutdown_hits.load(Ordering::SeqCst) >= 1);

    let post_shutdown_status = get_sidecar_status_from(&manager).unwrap();
    assert!(post_shutdown_status.shutdown_completed);
    assert_eq!(post_shutdown_status.shutdown_steps.len(), 4);

    // 4. Test restart_sidecars_from
    let restarted = restart_sidecars_from(&manager).expect("restart_sidecars");
    assert_eq!(restarted.overall_status, "healthy");
    assert!(!restarted.shutdown_completed);

    // 5. Verify logs & open_in_explorer
    let logs = query_logs_from(&manager, Some(25), Some("system".to_string())).unwrap();
    assert!(!logs.is_empty());

    let explorer_ok = open_in_explorer_with_mode(&tmp_db.to_string_lossy(), true).unwrap();
    assert!(explorer_ok.contains("Opened in file manager:"));

    magpie_running.store(false, Ordering::SeqCst);
    dsh_running.store(false, Ordering::SeqCst);
    let _ = std::fs::remove_file(&tmp_db);
    let _ = std::fs::remove_file(PathBuf::from(format!("{}-wal", tmp_db.display())));
    let _ = std::fs::remove_file(PathBuf::from(format!("{}-shm", tmp_db.display())));
}
