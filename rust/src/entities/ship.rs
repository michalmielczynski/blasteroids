use bevy::prelude::*;
use crate::config::AppConfig;
use super::{Position, Velocity, Rotation};

/// Marker component for the player ship
#[derive(Component)]
pub struct ShipMarker {
    pub thrusting: bool,
    pub rotating_left: bool,
    pub rotating_right: bool,
    pub just_shot: bool,
}

impl Default for ShipMarker {
    fn default() -> Self {
        Self {
            thrusting: false,
            rotating_left: false,
            rotating_right: false,
            just_shot: false,
        }
    }
}

/// Spawn the player ship at center of playfield
pub fn spawn_ship(commands: &mut Commands, materials: &super::GameMaterials, meshes: &mut Assets<Mesh>) {
    let mesh_handle = super::create_ship_mesh(meshes);

    commands.spawn((
        ShipMarker::default(),
        Position::default(),
        Velocity::default(),
        Rotation { angle: -std::f32::consts::FRAC_PI_2 }, // Point up (Y+)
        super::Radius { value: 0.65 },
        super::Wrappable,
        Name::new("Ship"),
        Mesh3d(mesh_handle),
        MeshMaterial3d(materials.ship.clone()),
    ));
}

/// Update ship movement based on input flags and physics
pub fn update_ship_movement(
    time: Res<Time>,
    config: Res<AppConfig>,
    mut query: Query<(
        &mut Transform,
        &mut Position,
        &mut Velocity,
        &mut Rotation,
        &mut ShipMarker,
    )>,
) {
    let Ok((mut transform, mut pos, mut vel, mut rot, marker)) = query.get_single_mut() else {
        return;
    };

    let dt = time.delta_secs();

    // Rotation
    if marker.rotating_left {
        rot.angle -= config.ship_rotation_speed * dt;
    }
    if marker.rotating_right {
        rot.angle += config.ship_rotation_speed * dt;
    }

    // Thrust — apply acceleration in direction ship is facing
    if marker.thrusting {
        let thrust_x = rot.angle.cos() * config.ship_acceleration * dt;
        let thrust_y = rot.angle.sin() * config.ship_acceleration * dt;
        vel.x += thrust_x;
        vel.y += thrust_y;

        // Clamp velocity
        let speed = vel.magnitude();
        if speed > config.ship_max_velocity {
            let scale = config.ship_max_velocity / speed;
            vel.x *= scale;
            vel.y *= scale;
        }
    }

    // Apply friction (damping)
    vel.x *= 0.96;
    vel.y *= 0.96;

    // Update position
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;

    // Wrap around playfield edges
    super::wrap_position(&mut pos, &config);

    // Sync with transform
    pos.apply_to_transform(&mut transform);
    rot.apply_to_transform(&mut transform);
}

/// Handle shooting — spawn bullet from ship nose
pub fn handle_shooting(
    config: Res<AppConfig>,
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    materials: Option<Res<super::GameMaterials>>,
    mut query: Query<(
        &Position,
        &Rotation,
        &Velocity,
        &mut ShipMarker,
    )>,
    bullet_count: Query<Entity, With<BulletMarker>>,
) {
    let Ok((ship_pos, ship_rot, ship_vel, mut marker)) = query.get_single_mut() else {
        return;
    };

    if !marker.just_shot {
        return;
    }

    // Check bullet limit
    if bullet_count.iter().count() >= config.max_bullets_on_screen {
        return;
    }

    marker.just_shot = false;

    // Bullet spawns at ship nose, inherits ship velocity + forward speed
    let nose_offset = 0.8;
    let bx = ship_pos.x + ship_rot.angle.cos() * nose_offset;
    let by = ship_pos.y + ship_rot.angle.sin() * nose_offset;

    let bullet_vel_x = ship_vel.x + ship_rot.angle.cos() * config.bullet_speed;
    let bullet_vel_y = ship_vel.y + ship_rot.angle.sin() * config.bullet_speed;

    if let Some(mats) = &materials {
        let mesh_handle = super::create_bullet_mesh(&mut meshes);
        commands.spawn((
            Name::new("Bullet"),
            Position { x: bx, y: by },
            Velocity { x: bullet_vel_x, y: bullet_vel_y },
            super::Lifetime::new(config.bullet_lifetime),
            super::Radius { value: 0.15 },
            BulletMarker,
            Mesh3d(mesh_handle),
            MeshMaterial3d(mats.bullet.clone()),
        ));
    } else {
        commands.spawn((
            Name::new("Bullet"),
            Position { x: bx, y: by },
            Velocity { x: bullet_vel_x, y: bullet_vel_y },
            super::Lifetime::new(config.bullet_lifetime),
            super::Radius { value: 0.15 },
            BulletMarker,
        ));
    }
}

/// Marker for player bullets
#[derive(Component)]
pub struct BulletMarker;
