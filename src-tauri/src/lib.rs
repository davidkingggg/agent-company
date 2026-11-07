pub mod commands;
pub mod sidecar;

use crate::commands::{get_sidecar_status_from, graceful_shutdown_from, open_in_explorer_with_mode};
use crate::sidecar::SidecarManager;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const APP_WINDOW_TITLE: &str = "🏢 智能体公司 Agent Company";
pub const APP_IDENTIFIER: &str = "com.agentcompany.desktop";
pub const DEFAULT_WINDOW_WIDTH: u32 = 1440;
pub const DEFAULT_WINDOW_HEIGHT: u32 = 900;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TauriWindowConfig {
    pub label: String,
    pub title: String,
    pub width: u32,
    pub height: u32,
    #[serde(default = "default_min_width")]
    pub min_width: u32,
    #[serde(default = "default_min_height")]
    pub min_height: u32,
    #[serde(default = "default_true")]
    pub resizable: bool,
    #[serde(default = "default_true")]
    pub center: bool,
    #[serde(default = "default_true")]
    pub decorations: bool,
}

fn default_min_width() -> u32 {
    1100
}
fn default_min_height() -> u32 {
    720
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TauriTrayConfig {
    pub id: String,
    pub icon_path: String,
    pub tooltip: String,
    #[serde(default)]
    pub menu_on_left_click: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayMenuItem {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub accelerator: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutBinding {
    pub accelerator: String,
    pub action_id: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeConfig {
    pub product_name: String,
    pub version: String,
    pub identifier: String,
    pub main_window: TauriWindowConfig,
    pub tray_icon: TauriTrayConfig,
    pub tray_menu: Vec<TrayMenuItem>,
    pub global_shortcuts: Vec<GlobalShortcutBinding>,
    pub bundle_resources: Vec<String>,
}

pub fn default_tauri_conf_path() -> PathBuf {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/home/antigravity/agent-company/src-tauri"));
    let candidate = manifest_dir.join("tauri.conf.json");
    if candidate.exists() {
        return candidate;
    }
    PathBuf::from("/home/antigravity/agent-company/src-tauri/tauri.conf.json")
}

pub fn build_tray_menu() -> Vec<TrayMenuItem> {
    vec![
        TrayMenuItem {
            id: "show_window".to_string(),
            label: "显示主窗口 (🏢 智能体公司)".to_string(),
            enabled: true,
            accelerator: None,
        },
        TrayMenuItem {
            id: "focus_attention".to_string(),
            label: "打开董事长待办中心 (📌 Attention Gate)".to_string(),
            enabled: true,
            accelerator: Some("Ctrl+Shift+A".to_string()),
        },
        TrayMenuItem {
            id: "sidecar_status".to_string(),
            label: "Sidecar 状态检查 (Magpie :18888 / DSH :18889)".to_string(),
            enabled: true,
            accelerator: None,
        },
        TrayMenuItem {
            id: "open_vault".to_string(),
            label: "打开 Obsidian 记忆库目录".to_string(),
            enabled: true,
            accelerator: None,
        },
        TrayMenuItem {
            id: "quit".to_string(),
            label: "安全退出 (4-Step Graceful Shutdown)".to_string(),
            enabled: true,
            accelerator: Some("Ctrl+Q".to_string()),
        },
    ]
}

pub fn default_global_shortcuts() -> Vec<GlobalShortcutBinding> {
    vec![
        GlobalShortcutBinding {
            accelerator: "Ctrl+Shift+A".to_string(),
            action_id: "toggle_attention_center".to_string(),
            description: "唤醒主窗口并聚焦董事长待办审批中心".to_string(),
        },
        GlobalShortcutBinding {
            accelerator: "Alt+Space".to_string(),
            action_id: "quick_dispatch_input".to_string(),
            description: "快速唤起项目群聊派单输入框".to_string(),
        },
    ]
}

pub fn load_tauri_conf(conf_path: Option<&Path>) -> Result<DesktopRuntimeConfig, String> {
    let target = conf_path
        .map(|p| p.to_path_buf())
        .unwrap_or_else(default_tauri_conf_path);

    let raw = fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read tauri.conf.json at {}: {}", target.display(), e))?;

    let root: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid JSON in tauri.conf.json: {}", e))?;

    let product_name = root
        .get("productName")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing productName in tauri.conf.json".to_string())?
        .to_string();

    let version = root
        .get("version")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing version in tauri.conf.json".to_string())?
        .to_string();

    let identifier = root
        .get("identifier")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing identifier in tauri.conf.json".to_string())?
        .to_string();

    let windows_arr = root
        .get("app")
        .and_then(|a| a.get("windows"))
        .and_then(|w| w.as_array())
        .ok_or_else(|| "Missing app.windows array in tauri.conf.json".to_string())?;

    if windows_arr.is_empty() {
        return Err("app.windows in tauri.conf.json cannot be empty".to_string());
    }

    let main_window: TauriWindowConfig = serde_json::from_value(windows_arr[0].clone())
        .map_err(|e| format!("Invalid app.windows[0] config: {}", e))?;

    let tray_val = root
        .get("app")
        .and_then(|a| a.get("trayIcon"))
        .ok_or_else(|| "Missing app.trayIcon in tauri.conf.json".to_string())?;

    let tray_icon: TauriTrayConfig = serde_json::from_value(tray_val.clone())
        .map_err(|e| format!("Invalid app.trayIcon config: {}", e))?;

    let bundle_resources: Vec<String> = root
        .get("bundle")
        .and_then(|b| b.get("resources"))
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let mut global_shortcuts = default_global_shortcuts();
    if let Some(configured_shortcuts) = root
        .get("plugins")
        .and_then(|p| p.get("globalShortcut"))
        .and_then(|g| g.get("shortcuts"))
        .and_then(|s| s.as_array())
    {
        for item in configured_shortcuts {
            if let Some(acc) = item.as_str() {
                if !global_shortcuts
                    .iter()
                    .any(|b| b.accelerator.eq_ignore_ascii_case(acc))
                {
                    global_shortcuts.push(GlobalShortcutBinding {
                        accelerator: acc.to_string(),
                        action_id: "custom_shortcut".to_string(),
                        description: format!("Registered global shortcut {}", acc),
                    });
                }
            }
        }
    }

    Ok(DesktopRuntimeConfig {
        product_name,
        version,
        identifier,
        main_window,
        tray_icon,
        tray_menu: build_tray_menu(),
        global_shortcuts,
        bundle_resources,
    })
}

pub fn handle_tray_menu_event(manager: &SidecarManager, menu_id: &str) -> Result<Value, String> {
    match menu_id {
        "show_window" => {
            manager.append_log("system", "lifecycle", "info", "Tray action: show_window");
            Ok(json!({
                "action": "show_window",
                "windowLabel": "main",
                "visible": true,
                "focused": true
            }))
        }
        "focus_attention" => {
            manager.append_log("system", "lifecycle", "info", "Tray action: focus_attention");
            Ok(json!({
                "action": "focus_attention",
                "windowLabel": "main",
                "panel": "attention_center"
            }))
        }
        "sidecar_status" => {
            let status = get_sidecar_status_from(manager)?;
            serde_json::to_value(status).map_err(|e| e.to_string())
        }
        "open_vault" => {
            let vault_dir = &manager.config().vault_dir;
            let _ = fs::create_dir_all(vault_dir);
            let msg = open_in_explorer_with_mode(&vault_dir.to_string_lossy(), true)?;
            Ok(json!({
                "action": "open_vault",
                "vaultPath": vault_dir.to_string_lossy(),
                "result": msg
            }))
        }
        "quit" => {
            let report = graceful_shutdown_from(manager)?;
            serde_json::to_value(report).map_err(|e| e.to_string())
        }
        other => Err(format!("Unsupported tray menu item id: {}", other)),
    }
}

pub fn handle_global_shortcut_event(
    manager: &SidecarManager,
    accelerator: &str,
) -> Result<Value, String> {
    let bindings = default_global_shortcuts();
    let matched = bindings
        .iter()
        .find(|b| b.accelerator.eq_ignore_ascii_case(accelerator.trim()))
        .ok_or_else(|| format!("Unregistered global shortcut: {}", accelerator))?;

    manager.append_log(
        "system",
        "lifecycle",
        "info",
        format!(
            "Global shortcut triggered: {} -> {}",
            matched.accelerator, matched.action_id
        ),
    );

    Ok(json!({
        "ok": true,
        "accelerator": matched.accelerator,
        "actionId": matched.action_id,
        "description": matched.description,
        "windowFocused": true
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::SidecarConfig;

    #[test]
    fn test_f18_load_tauri_conf_validates_window_tray_shortcuts_and_resources() {
        let cfg = load_tauri_conf(None).expect("tauri.conf.json should load cleanly");
        assert_eq!(cfg.product_name, "Agent Company");
        assert_eq!(cfg.version, "2.0.0");
        assert_eq!(cfg.identifier, APP_IDENTIFIER);
        assert_eq!(cfg.main_window.label, "main");
        assert_eq!(cfg.main_window.title, APP_WINDOW_TITLE);
        assert_eq!(cfg.main_window.width, DEFAULT_WINDOW_WIDTH);
        assert_eq!(cfg.main_window.height, DEFAULT_WINDOW_HEIGHT);
        assert!(cfg.main_window.resizable);
        assert_eq!(cfg.tray_icon.id, "main-tray");
        assert_eq!(cfg.tray_icon.tooltip, APP_WINDOW_TITLE);
        assert!(cfg.tray_menu.iter().any(|m| m.id == "show_window"));
        assert!(cfg.tray_menu.iter().any(|m| m.id == "quit"));
        assert!(cfg
            .global_shortcuts
            .iter()
            .any(|s| s.accelerator == "Ctrl+Shift+A"));
        assert!(cfg
            .global_shortcuts
            .iter()
            .any(|s| s.accelerator == "Alt+Space"));
        assert!(cfg
            .bundle_resources
            .iter()
            .any(|r| r.contains("magpie.exe")));
        assert!(cfg
            .bundle_resources
            .iter()
            .any(|r| r.contains("bge-small-zh-v1.5")));
        assert!(cfg
            .bundle_resources
            .iter()
            .any(|r| r.contains("dsh-bundle")));
    }

    #[test]
    fn test_f18_tray_and_shortcut_handlers() {
        let manager = SidecarManager::new(SidecarConfig::default());

        let show_res = handle_tray_menu_event(&manager, "show_window").unwrap();
        assert_eq!(show_res["action"], "show_window");
        assert_eq!(show_res["visible"], true);

        let shortcut_res = handle_global_shortcut_event(&manager, "Ctrl+Shift+A").unwrap();
        assert_eq!(shortcut_res["actionId"], "toggle_attention_center");

        assert!(handle_tray_menu_event(&manager, "unknown_item").is_err());
        assert!(handle_global_shortcut_event(&manager, "Ctrl+Alt+Delete").is_err());

        let quit_res = handle_tray_menu_event(&manager, "quit").unwrap();
        assert_eq!(quit_res["ok"], true);
        assert_eq!(quit_res["exited"], true);
    }
}
