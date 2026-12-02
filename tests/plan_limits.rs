//! A workspace's plan limits calls: a call ends when its time is up.

mod common;

use ortus_core::plans::Limits;
use ortus_core::runtime::block_on;

#[test]
fn a_call_ends_when_the_plans_time_is_up() {
    let (_, instance, _keep) = common::installations().remove(0);
    let now = ortus_core::program::now_ms();
    for (id, started) in [
        ("c_long", now - 41 * 60_000),
        ("c_short", now - 10 * 60_000),
    ] {
        block_on(instance.store.execute(
            "INSERT INTO calls_calls (id, room, node, started_by, started_at) VALUES ($1, $2, 'n', 'u', $3)",
            &[id.into(), format!("room-{id}").as_str().into(), started.into()],
        ))
        .unwrap();
    }
    let ended = |id: &str| {
        block_on(instance.store.query(
            "SELECT ended_at IS NOT NULL FROM calls_calls WHERE id = $1",
            &[id.into()],
        ))
        .unwrap()[0]
            .int(0)
            .unwrap()
            == 1
    };
    // No limit: a sweep ends neither (both have someone, as far as it knows).
    block_on(instance.store.execute(
        "INSERT INTO calls_nodes (id, signal, token_sealed, seen_at) VALUES ('n', 'http://x', 't', $1)",
        &[now.into()],
    ))
    .unwrap();
    for id in ["c_long", "c_short"] {
        block_on(instance.store.execute(
            "INSERT INTO calls_sessions (id, call, user_id, joined_at, seen_at, muted, camera) VALUES ($1, $2, 'u', $3, $3, 0, 0)",
            &[format!("s-{id}").as_str().into(), id.into(), now.into()],
        ))
        .unwrap();
    }
    block_on(ortus_calls::sweep(&instance)).unwrap();
    assert!(!ended("c_long") && !ended("c_short"));
    instance.set_limits(Limits {
        plan: "free".into(),
        call_minutes: Some(40),
        call_people: Some(4),
        ..Limits::default()
    });
    block_on(ortus_calls::sweep(&instance)).unwrap();
    assert!(ended("c_long"), "past 40 minutes");
    assert!(!ended("c_short"));
}
