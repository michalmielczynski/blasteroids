use bevy::prelude::*;
use crate::config::AppConfig;
use crate::entities::{Position, Velocity, Radius, Destructible};
use crate::entities::ship::{ShipMarker, BulletMarker};
use crate::entities::asteroid::{AsteroidMarker, AsteroidSize};

/// Game score resource
#[derive(Resource, Default)]
pub struct Score {
    pub value: i32,
    pub lives: i32,
    pub wave: u32,
}

/// Initialize game resources at startup
pub fn initialize_game(
    mut commands: Commands,
    config: Res<AppConfig>,
    materials: Res<crate::entities::GameMaterials>,
    mut meshes: ResMut<Assets<Mesh>>,
) {
    commands.insert_resource(Score {
        value: 0,
        lives: config.starting_lives,
        wave: 1,
    });

    // Spawn the ship
    crate::entities::ship::spawn_ship(&mut commands, &materials, &mut meshes);
}

/// Check collisions between bullets and asteroids, ship and asteroids
pub fn check_collisions(
    config: Res<AppConfig>,
    mut commands: Commands,
    mut score: ResMut<Score>,
    mut meshes: ResMut<Assets<Mesh>>,
    materials: Option<Res<crate::entities::GameMaterials>>,
    bullet_query: Query<(Entity, &Position, &Radius), With<BulletMarker>>,
    asteroid_query: Query<(Entity, &Position, &Radius, &AsteroidSize, &Destructible)>,
    ship_query: Query<(&Position, &Radius), With<ShipMarker>>,
) {
    let mats = materials.as_ref().map(|r| r.as_ref());

    // Bullet vs Asteroid collisions
    for (bullet_entity, bullet_pos, bullet_radius) in bullet_query.iter() {
        let mut hit = false;

        for (asteroid_entity, asteroid_pos, asteroid_radius, asteroid_size, destructible) in asteroid_query.iter() {
            let dist_sq = crate::entities::wrapped_distance_sq(bullet_pos, asteroid_pos, &config);
            let combined_radius = bullet_radius.value + asteroid_radius.value;

            if dist_sq <= combined_radius * combined_radius {
                // Hit! Add score
                score.value += destructible.score_value;

                // Split or destroy asteroid
                crate::entities::asteroid::split_asteroid(
                    asteroid_entity,
                    &mut commands,
                    &config,
                    *asteroid_pos,
                    *asteroid_size,
                    &mut meshes,
                    mats,
                );

                hit = true;
                break; // One bullet hits one asteroid
            }
        }

        if hit {
            commands.entity(bullet_entity).despawn();
        }
    }

    // Ship vs Asteroid collisions
    for (ship_pos, ship_radius) in ship_query.iter() {
        for (asteroid_entity, asteroid_pos, asteroid_radius, _, _) in asteroid_query.iter() {
            let dist_sq = crate::entities::wrapped_distance_sq(ship_pos, asteroid_pos, &config);
            let combined_radius = ship_radius.value + asteroid_radius.value;

            if dist_sq <= combined_radius * combined_radius {
                // Ship hit! Lose a life
                score.lives -= 1;

                if score.lives > 0 {
                    // Destroy the asteroid that hit us (simple handling for now)
                    commands.entity(asteroid_entity).despawn();
                }
            }
        }
    }
}

/// Remove expired entities
pub fn cleanup_expired_entities(
    mut commands: Commands,
    query: Query<(Entity, &crate::entities::Lifetime)>,
) {
    for (entity, lifetime) in query.iter() {
        if lifetime.remaining <= 0.0 {
            commands.entity(entity).despawn();
        }
    }
}

/// Check wave completion and game over conditions
pub fn check_wave_completion(
    mut score: ResMut<Score>,
    config: Res<AppConfig>,
    asteroid_count: Query<Entity, With<AsteroidMarker>>,
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    materials: Option<Res<crate::entities::GameMaterials>>,
    mut next_state: ResMut<NextState<crate::app_state::AppState>>,
) {
    // Check game over
    if score.lives <= 0 {
        next_state.set(crate::app_state::AppState::GameOver);
        return;
    }

    // Check if all asteroids destroyed — spawn new wave
    if asteroid_count.iter().count() == 0 && score.wave > 0 {
        score.wave += 1;
        let count = (config.initial_asteroid_count as f32
            + config.wave_asteroid_growth * (score.wave as f32 - 1.0)) as usize;

        let mats = materials.as_ref().map(|r| r.as_ref());
        for _ in 0..count {
            crate::entities::asteroid::spawn_asteroid(&mut commands, &config, 0, &mut meshes, mats);
        }
    }
}

/// Spawn a wave of asteroids (called on entering Playing state)
pub fn spawn_wave(
    config: Res<AppConfig>,
    score: Res<Score>,
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    materials: Option<Res<crate::entities::GameMaterials>>,
    asteroid_exists: Query<Entity, With<AsteroidMarker>>,
) {
    // Only spawn initial wave if no asteroids exist yet
    if !asteroid_exists.is_empty() {
        return;
    }

    let wave = score.wave;
    let count = if wave == 1 {
        config.initial_asteroid_count
    } else {
        (config.initial_asteroid_count as f32
            + config.wave_asteroid_growth * (wave as f32 - 1.0)) as usize
    };

    let mats = materials.as_ref().map(|r| r.as_ref());
    for _ in 0..count {
        crate::entities::asteroid::spawn_asteroid(&mut commands, &config, 0, &mut meshes, mats);
    }
}
