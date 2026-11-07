#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use agent_company_tauri::commands::{
    decide_attention, dispatch_task, edit_vault_note, get_company_state, get_sidecar_status,
    graceful_shutdown, intervene_dm, open_in_explorer, query_logs, recover_batch,
    restart_sidecars, save_employee, search_memory,
};
use agent_company_tauri::sidecar::SidecarManager;
use agent_company_tauri::{
    build_tray_menu, default_global_shortcuts, handle_global_shortcut_event,
    handle_tray_menu_event, load_tauri_conf, APP_WINDOW_TITLE,
};
use serde_json::json;
pub const TRAY_MENU_ITEMS: &[&str] = &["show", "hide", "quit"];
pub const GLOBAL_SHORTCUTS: &[&str] = &["CommandOrControl+Shift+A", "CommandOrControl+Shift+D"];
pub const SINGLE_INSTANCE_ID: &str = "com.agentcompany.desktop.single-instance";

pub fn registered_tauri_command_names() -> Vec<&'static str> {
    vec![
        "open_in_explorer",
        "query_logs",
        "get_sidecar_status",
        "graceful_shutdown",
        "restart_sidecars",
        "get_company_state",
        "dispatch_task",
        "recover_batch",
        "decide_attention",
        "intervene_dm",
        "save_employee",
        "search_memory",
        "edit_vault_note",
    ]
}

fn run_cli_mode(args: &[String]) -> Option<i32> {
    if args.iter().any(|a| a == "--version" || a == "-V") {
        println!("agent-company 2.0.0 ({})", APP_WINDOW_TITLE);
        return Some(0);
    }

    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!(
            "{}\nUsage: agent-company [--verify-config] [--status] [--test-shutdown] [--version]",
            APP_WINDOW_TITLE
        );
        return Some(0);
    }

    if args
        .iter()
        .any(|a| a == "--verify-config" || a == "--print-config")
    {
        match load_tauri_conf(None) {
            Ok(cfg) => {
                let output = json!({
                    "ok": true,
                    "config": cfg,
                    "registeredCommands": registered_tauri_command_names(),
                    "trayMenu": build_tray_menu(),
                    "globalShortcuts": default_global_shortcuts(),
                });
                println!(
                    "{}",
                    serde_json::to_string_pretty(&output).unwrap_or_else(|_| "{}".to_string())
                );
                return Some(0);
            }
            Err(err) => {
                eprintln!("Configuration verification failed: {}", err);
                return Some(1);
            }
        }
    }

    if args.iter().any(|a| a == "--status") {
        match get_sidecar_status() {
            Ok(status) => {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&status).unwrap_or_else(|_| "{}".to_string())
                );
                return Some(0);
            }
            Err(err) => {
                eprintln!("Failed to query sidecar status: {}", err);
                return Some(1);
            }
        }
    }

    if args.iter().any(|a| a == "--test-shutdown") {
        match graceful_shutdown() {
            Ok(report) => {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string())
                );
                return Some(0);
            }
            Err(err) => {
                eprintln!("Graceful shutdown failed: {}", err);
                return Some(1);
            }
        }
    }

    None
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if let Some(exit_code) = run_cli_mode(&args[1..]) {
        process::exit(exit_code);
    }

    let runtime_conf = match load_tauri_conf(None) {
        Ok(cfg) => cfg,
        Err(err) => {
            eprintln!("Fatal: unable to load tauri.conf.json: {}", err);
            process::exit(1);
        }
    };

    let manager = SidecarManager::global();
    manager.append_log(
        "system",
        "lifecycle",
        "info",
        format!(
            "Bootstrapping {} v{} ({}x{})",
            runtime_conf.main_window.title,
            runtime_conf.version,
            runtime_conf.main_window.width,
            runtime_conf.main_window.height
        ),
    );

    // Ensure all native Tauri and DSH IPC command symbols are linked and accessible
    std::hint::black_box((
        open_in_explorer,
        query_logs,
        get_sidecar_status,
        graceful_shutdown,
        restart_sidecars,
        get_company_state,
        dispatch_task,
        recover_batch,
        decide_attention,
        intervene_dm,
        save_employee,
        search_memory,
        edit_vault_note,
        handle_tray_menu_event,
        handle_global_shortcut_event,
    ));

    let status = manager.start_all().unwrap_or_else(|_| manager.get_status());
    println!(
        "{}",
        serde_json::to_string_pretty(&json!({
            "app": runtime_conf.main_window.title,
            "window": {
                "width": runtime_conf.main_window.width,
                "height": runtime_conf.main_window.height,
            },
            "sidecars": status,
            "registeredCommands": registered_tauri_command_names(),
        }))
        .unwrap_or_default()
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_f18_main_cli_modes_and_registered_commands() {
        let cmds = registered_tauri_command_names();
        assert!(cmds.contains(&"open_in_explorer"));
        assert!(cmds.contains(&"query_logs"));
        assert!(cmds.contains(&"get_sidecar_status"));
        assert!(cmds.contains(&"graceful_shutdown"));
        assert!(cmds.contains(&"get_company_state"));
        assert!(cmds.contains(&"dispatch_task"));

        assert_eq!(run_cli_mode(&["--version".to_string()]), Some(0));
        assert_eq!(run_cli_mode(&["--verify-config".to_string()]), Some(0));
        assert_eq!(run_cli_mode(&["--status".to_string()]), Some(0));
        assert_eq!(run_cli_mode(&["--test-shutdown".to_string()]), Some(0));
    }
}
