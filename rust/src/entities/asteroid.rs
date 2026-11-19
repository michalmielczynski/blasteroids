use bevy::prelude::*;
use rand::Rng;
use crate::config::AppConfig;
use super::{Position, Velocity, Rotation, Destructible};

/// Asteroid size tier: Large(0), Medium(1), Small(2)
#[derive(Component, Clone, Copy, Debug)]
pub struct AsteroidSize(pub u8);

impl Default for AsteroidSize {
    fn default() -> Self {
        Self(0) // Large
    }
}

/// Marker for asteroids
#[derive(Component)]
pub struct AsteroidMarker;

/// Rotation speed for visual spin (not physics-facing direction)
#[derive(Component, Clone, Copy)]
pub struct AsteroidRotationSpeed(pub f32);

impl Default for AsteroidRotationSpeed {
    fn default() -> Self {
        Self(1.0)
    }
}

static mut ASTEROID_SEED: u64 = 42;

fn next_asteroid_seed() -> u64 {
    unsafe {
        ASTEROID_SEED = ASTEROID_SEED.wrapping_add(0x9E3779B97F4A7C15);
        ASTEROID_SEED
    }
}

/// Spawn a single asteroid at a random position away from the center (where ship spawns)
pub fn spawn_asteroid(
    commands: &mut Commands,
    config: &AppConfig,
    size: u8,
    meshes: &mut Assets<Mesh>,
    materials: Option<&super::GameMaterials>,
) {
    let mut rng = rand::rng();

    // Random position on playfield edge or far from center
    let angle = rng.random_range(0.0..std::f32::consts::TAU);
    let dist = rng.random_range(15.0..config.playfield_width / 2.5);
    let half_w = config.playfield_width / 2.0;
    let half_h = config.playfield_height / 2.0;
    let x = (angle.cos() * dist).clamp(-half_w + 1.0, half_w - 1.0);
    let y = (angle.sin() * dist).clamp(-half_h + 1.0, half_h - 1.0);

    // Random velocity
    let speed = rng.random_range(1.0..4.0);
    let vel_angle = rng.random_range(0.0..std::f32::consts::TAU);
    let vx = vel_angle.cos() * speed;
    let vy = vel_angle.sin() * speed;

    // Random rotation velocity (visual only)
    let rot_speed = rng.random_range(-3.0..3.0);

    let radius = match size {
        0 => 1.5,
        1 => 0.75,
        _ => 0.4,
    };

    // Score value for this size
    let score_value = config.asteroid_scores.get(size as usize).copied().unwrap_or(100);

    let seed = next_asteroid_seed();
    let mesh_handle = super::create_asteroid_mesh(meshes, seed, radius);

    if let Some(mats) = materials {
        commands.spawn((
            AsteroidMarker,
            AsteroidSize(size),
            Position { x, y },
            Velocity { x: vx, y: vy },
            Rotation { angle: rng.random_range(0.0..std::f32::consts::TAU) },
            super::Radius { value: radius },
            Destructible { score_value },
            AsteroidRotationSpeed(rot_speed),
            super::Wrappable,
            Name::new("Asteroid"),
            Mesh3d(mesh_handle),
            MeshMaterial3d(mats.asteroid.clone()),
        ));
    } else {
        commands.spawn((
            AsteroidMarker,
            AsteroidSize(size),
            Position { x, y },
            Velocity { x: vx, y: vy },
            Rotation { angle: rng.random_range(0.0..std::f32::consts::TAU) },
            super::Radius { value: radius },
            Destructible { score_value },
            AsteroidRotationSpeed(rot_speed),
            super::Wrappable,
            Name::new("Asteroid"),
        ));
    }
}

/// Update asteroid positions and rotation
pub fn update_asteroids(
    time: Res<Time>,
    config: Res<AppConfig>,
    mut query: Query<(
        &mut Transform,
        &mut Position,
        &Velocity,
        &mut Rotation,
        &AsteroidRotationSpeed,
    )>,
) {
    let dt = time.delta_secs();

    for (mut transform, mut pos, vel, mut rot, rot_speed) in query.iter_mut() {
        // Move
        pos.x += vel.x * dt;
        pos.y += vel.y * dt;

        // Wrap
        super::wrap_position(&mut pos, &config);

        // Rotate (visual spin)
        rot.angle += rot_speed.0 * dt;

        // Sync transform
        pos.apply_to_transform(&mut transform);
        rot.apply_to_transform(&mut transform);
    }
}

/// Split an asteroid into two smaller ones or destroy it
pub fn split_asteroid(
    entity: Entity,
    commands: &mut Commands,
    config: &AppConfig,
    parent_pos: Position,
    parent_size: AsteroidSize,
    meshes: &mut Assets<Mesh>,
    materials: Option<&super::GameMaterials>,
) {
    // Remove the original
    commands.entity(entity).despawn();

    let next_size = parent_size.0 + 1;

    if next_size >= 2 {
        // Small asteroid — just destroy (particles would go here in phase 5)
        return;
    }

    // Spawn two smaller asteroids
    for _ in 0..2 {
        let mut rng = rand::rng();
        let spread_angle = rng.random_range(0.0..std::f32::consts::TAU);
        let speed = rng.random_range(1.5..4.0);

        let radius = if next_size == 1 { 0.75 } else { 0.4 };
        let score_value = config.asteroid_scores.get(next_size as usize).copied().unwrap_or(100);

        let seed = next_asteroid_seed();
        let mesh_handle = super::create_asteroid_mesh(meshes, seed, radius);

        if let Some(mats) = materials {
            commands.spawn((
                AsteroidMarker,
                AsteroidSize(next_size),
                Position { x: parent_pos.x, y: parent_pos.y },
                Velocity {
                    x: spread_angle.cos() * speed,
                    y: spread_angle.sin() * speed,
                },
                Rotation { angle: rng.random_range(0.0..std::f32::consts::TAU) },
                super::Radius { value: radius },
                Destructible { score_value },
                AsteroidRotationSpeed(rng.random_range(-3.0..3.0)),
                super::Wrappable,
                Name::new("Asteroid"),
                Mesh3d(mesh_handle),
                MeshMaterial3d(mats.asteroid.clone()),
            ));
        } else {
            commands.spawn((
                AsteroidMarker,
                AsteroidSize(next_size),
                Position { x: parent_pos.x, y: parent_pos.y },
                Velocity {
                    x: spread_angle.cos() * speed,
                    y: spread_angle.sin() * speed,
                },
                Rotation { angle: rng.random_range(0.0..std::f32::consts::TAU) },
                super::Radius { value: radius },
                Destructible { score_value },
                AsteroidRotationSpeed(rng.random_range(-3.0..3.0)),
                super::Wrappable,
                Name::new("Asteroid"),
            ));
        }
    }
}
