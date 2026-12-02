//! Hosted Ortus: one media node for every workspace. It registers in each
//! open workspace (also one opened after it started), each with its token
//! sealed under that workspace's own key, and leaves them all when it
//! stops.

use std::sync::Arc;
use std::time::Duration;

use ortus_core::config::Config;
use ortus_core::hosted::{Settings, Workspaces};
use ortus_core::instance::Instance;

fn nodes(instance: &Arc<Instance>) -> Vec<(String, String)> {
    ortus_core::runtime::block_on(
        instance
            .store
            .query("SELECT id, token_sealed FROM calls_nodes", &[]),
    )
    .unwrap()
    .iter()
    .map(|r| {
        (
            r.text(0).unwrap_or_default().to_string(),
            format!("{:?}", r.get(1)),
        )
    })
    .collect()
}

fn wait_for(what: &str, check: impl Fn() -> bool) {
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    while !check() {
        assert!(std::time::Instant::now() < deadline, "{what}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn one_media_node_serves_every_open_workspace() {
    std::env::set_var("ORTUS_MEDIA_LISTEN", "127.0.0.1:0");
    let root = std::env::temp_dir().join(format!(
        "ortus-calls-hosted-{}",
        ortus_core::auth::random_hex(6)
    ));
    let dir = root.to_string_lossy().to_string();
    let base = Config::load(None, &|name| match name {
        "ORTUS_DATA_DIR" => Some(dir.clone()),
        "ORTUS_APPS_OFF" => Some("none".into()),
        _ => None,
    })
    .unwrap();
    let settings = Settings {
        root: root.clone(),
        domain: "ortus.test".into(),
        scheme: "http".into(),
    };
    let workspaces =
        ortus_core::runtime::block_on(Workspaces::new(base, settings, ortus_calls::apps()))
            .unwrap();
    let (_, alpha) = ortus_core::runtime::block_on(workspaces.create("alpha", 0)).unwrap();
    let (_, beta) = ortus_core::runtime::block_on(workspaces.create("beta", 0)).unwrap();

    let (stop_tx, stop) = tokio::sync::watch::channel(false);
    let finder: Arc<dyn ortus_core::app::Finder> = Arc::clone(&workspaces) as _;
    let node = ortus_core::runtime::io().spawn(ortus_calls::node::run_hosted(finder, stop));
    wait_for("the node in alpha and beta", || {
        nodes(&alpha).len() == 1 && nodes(&beta).len() == 1
    });
    let (a, b) = (nodes(&alpha).remove(0), nodes(&beta).remove(0));
    assert_eq!(a.0, b.0, "one node");
    assert_ne!(a.1, b.1, "its token sealed under each workspace's own key");

    // Opened later: registered as it opens, not a beat later.
    let (_, gamma) = ortus_core::runtime::block_on(workspaces.create("gamma", 0)).unwrap();
    wait_for("the node in gamma", || nodes(&gamma).len() == 1);

    stop_tx.send(true).unwrap();
    ortus_core::runtime::block_on(node).unwrap().unwrap();
    for (name, instance) in [("alpha", &alpha), ("beta", &beta), ("gamma", &gamma)] {
        assert!(nodes(instance).is_empty(), "{name}: the node left");
    }
    drop((alpha, beta, gamma));
    std::fs::remove_dir_all(&root).ok();
}
