use bevy::prelude::*;
use crate::config::AppConfig;
use super::{Position, Velocity};

pub use super::ship::BulletMarker;

/// Update bullet positions and lifetimes
pub fn update_bullets(
    time: Res<Time>,
    config: Res<AppConfig>,
    mut commands: Commands,
    mut query: Query<(
        Entity,
        &mut Transform,
        &mut Position,
        &Velocity,
        &mut super::Lifetime,
        &BulletMarker,
    )>,
) {
    let dt = time.delta_secs();

    for (entity, mut transform, mut pos, vel, mut lifetime, _) in query.iter_mut() {
        // Move
        pos.x += vel.x * dt;
        pos.y += vel.y * dt;

        // Wrap
        super::wrap_position(&mut pos, &config);

        // Tick lifetime
        if !lifetime.tick(dt) {
            commands.entity(entity).despawn();
            continue;
        }

        // Sync transform
        pos.apply_to_transform(&mut transform);
    }
}
