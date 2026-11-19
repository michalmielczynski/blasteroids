pub mod ship;
pub mod asteroid;
pub mod bullet;

use bevy::prelude::*;
use bevy::render::render_resource::PrimitiveTopology;
use rand::Rng;
use crate::config::AppConfig;

/// Position in playfield coordinates (not world pixels)
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct Position {
    pub x: f32,
    pub y: f32,
}

impl Position {
    pub fn apply_to_transform(&self, transform: &mut Transform) {
        transform.translation.x = self.x;
        transform.translation.y = self.y;
    }
}

/// Velocity in playfield units per second
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct Velocity {
    pub x: f32,
    pub y: f32,
}

impl Velocity {
    pub fn magnitude(&self) -> f32 {
        (self.x * self.x + self.y * self.y).sqrt()
    }
}

/// Rotation angle in radians (Z-axis)
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct Rotation {
    pub angle: f32,
}

impl Rotation {
    pub fn apply_to_transform(&self, transform: &mut Transform) {
        transform.rotation = Quat::from_rotation_z(self.angle);
    }
}

/// Collision radius for bounding sphere checks
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct Radius {
    pub value: f32,
}

/// Marker for entities that should wrap at playfield edges
#[derive(Component)]
pub struct Wrappable;

/// Wrap position to stay within playfield bounds
pub fn wrap_position(pos: &mut Position, config: &AppConfig) {
    let half_w = config.playfield_width / 2.0;
    let half_h = config.playfield_height / 2.0;

    if pos.x > half_w {
        pos.x -= config.playfield_width;
    } else if pos.x < -half_w {
        pos.x += config.playfield_width;
    }

    if pos.y > half_h {
        pos.y -= config.playfield_height;
    } else if pos.y < -half_h {
        pos.y += config.playfield_height;
    }
}

/// Compute wrapped distance between two positions (accounts for screen wrapping)
pub fn wrapped_distance_sq(p1: &Position, p2: &Position, config: &AppConfig) -> f32 {
    let half_w = config.playfield_width / 2.0;
    let half_h = config.playfield_height / 2.0;

    let mut dx = (p1.x - p2.x).abs();
    let mut dy = (p1.y - p2.y).abs();

    if dx > half_w {
        dx = config.playfield_width - dx;
    }
    if dy > half_h {
        dy = config.playfield_height - dy;
    }

    dx * dx + dy * dy
}

/// Entity lifetime tracker (for bullets, particles, etc.)
#[derive(Component)]
pub struct Lifetime {
    pub remaining: f32, // seconds remaining
}

impl Lifetime {
    pub fn new(max: f32) -> Self {
        Self { remaining: max }
    }

    pub fn tick(&mut self, dt: f32) -> bool {
        self.remaining -= dt;
        self.remaining > 0.0
    }
}

/// Marker for entities that can be destroyed by bullets
#[derive(Component)]
pub struct Destructible {
    pub score_value: i32,
}

// ─── Mesh & Material creation ────────────────────────────────────────────────

/// Create a triangular ship mesh (non-indexed) and return its handle
pub fn create_ship_mesh(assets: &mut Assets<Mesh>) -> Handle<Mesh> {
    // Triangular prism — 12 triangles, no index buffer needed
    let positions: Vec<[f32; 3]> = vec![
        // Front face (3 tris from center)
        [0.0, 0.65, 0.05], [-0.45, -0.5, 0.05], [0.45, -0.5, 0.05],
        // Back face (reversed winding)
        [0.45, -0.5, -0.05], [-0.45, -0.5, -0.05], [0.0, 0.65, -0.05],
        // Right strip (2 tris)
        [0.0, 0.65, 0.05], [0.45, -0.5, 0.05], [0.45, -0.5, -0.05],
        [0.0, 0.65, 0.05], [0.45, -0.5, -0.05], [0.0, 0.65, -0.05],
        // Left strip (2 tris)
        [-0.45, -0.5, 0.05], [0.0, 0.65, 0.05], [0.0, 0.65, -0.05],
        [-0.45, -0.5, 0.05], [0.0, 0.65, -0.05], [-0.45, -0.5, -0.05],
        // Bottom strip (2 tris)
        [-0.45, -0.5, 0.05], [-0.45, -0.5, -0.05], [0.45, -0.5, -0.05],
        [-0.45, -0.5, 0.05], [0.45, -0.5, -0.05], [0.45, -0.5, 0.05],
    ];

    let normals: Vec<[f32; 3]> = vec![
        // Front
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        // Back
        [0., 0., -1.], [0., 0., -1.], [0., 0., -1.],
        // Right strip
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        // Left strip
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        // Bottom strip
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
    ];

    let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, Default::default());
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, positions);
    mesh.insert_attribute(Mesh::ATTRIBUTE_NORMAL, normals);

    assets.add(mesh)
}

/// Create an asteroid mesh (irregular polygon, non-indexed) and return handle
pub fn create_asteroid_mesh(assets: &mut Assets<Mesh>, seed: u64, radius: f32) -> Handle<Mesh> {
    let mut rng = rand::rng();
    // Use seed to skip ahead in the RNG for variety
    for _ in 0..(seed % 1000) {
        rng.random::<f32>();
    }

    let num_verts = rng.random_range(7..12);
    let thickness = 0.15;

    // Generate irregular polygon angles
    let mut angles: Vec<f32> = (0..num_verts)
        .map(|i| {
            (i as f32 / num_verts as f32) * std::f32::consts::TAU
                + rng.random_range(-0.15..0.15)
        })
        .collect();
    angles.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let t = thickness;
    let mut positions = Vec::new();
    let mut normals = Vec::new();

    // Front face vertices with varying radii
    let front: Vec<[f32; 3]> = angles.iter().map(|&a| {
        let r = radius * rng.random_range(0.7..1.3);
        [r * a.cos(), r * a.sin(), t]
    }).collect();

    // Back face vertices (slightly different)
    let back: Vec<[f32; 3]> = angles.iter().map(|&a| {
        let r = radius * rng.random_range(0.7..1.3);
        [r * a.cos(), r * a.sin(), -t]
    }).collect();

    // Front face fan triangles (from center)
    for i in 1..front.len()-1 {
        positions.extend([
            [0.0, 0.0, t], front[i-1], front[i],
        ]);
        normals.extend([
            [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        ]);
    }

    // Back face fan triangles (reversed winding)
    for i in 1..back.len()-1 {
        positions.extend([
            [0.0, 0.0, -t], back[i], back[i-1],
        ]);
        normals.extend([
            [0., 0., -1.], [0., 0., -1.], [0., 0., -1.],
        ]);
    }

    // Side strip triangles
    for i in 0..front.len() {
        let next = (i + 1) % front.len();
        positions.extend([
            front[i], back[next], front[next],
            front[i], back[i], back[next],
        ]);
        normals.extend([
            [0., 0., 0.], [0., 0., 0.], [0., 0., 0.],
            [0., 0., 0.], [0., 0., 0.], [0., 0., 0.],
        ]);
    }

    let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, Default::default());
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, positions);
    mesh.insert_attribute(Mesh::ATTRIBUTE_NORMAL, normals);

    assets.add(mesh)
}

/// Create a bullet mesh (small disc, non-indexed) and return handle
pub fn create_bullet_mesh(assets: &mut Assets<Mesh>) -> Handle<Mesh> {
    let radius = 0.12;
    let segments = 8;

    let mut positions = Vec::new();
    let mut normals = Vec::new();

    for i in 0..segments {
        let a0 = (i as f32 / segments as f32) * std::f32::consts::TAU;
        let a1 = ((i + 1) as f32 / segments as f32) * std::f32::consts::TAU;

        positions.extend([
            [0.0, 0.0, 0.0],
            [radius * a0.cos(), radius * a0.sin(), 0.0],
            [radius * a1.cos(), radius * a1.sin(), 0.0],
        ]);
        normals.extend([
            [0., 0., 1.], [0., 0., 1.], [0., 0., 1.],
        ]);
    }

    let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, Default::default());
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, positions);
    mesh.insert_attribute(Mesh::ATTRIBUTE_NORMAL, normals);

    assets.add(mesh)
}

/// Standard material resource key for game materials
#[derive(Resource)]
pub struct GameMaterials {
    pub ship: Handle<StandardMaterial>,
    pub asteroid: Handle<StandardMaterial>,
    pub bullet: Handle<StandardMaterial>,
}

impl FromWorld for GameMaterials {
    fn from_world(world: &mut World) -> Self {
        let mut materials = world.resource_mut::<Assets<StandardMaterial>>();

        Self {
            ship: materials.add(StandardMaterial {
                base_color: Color::srgb(1.0, 0.84, 0.0), // Gold/amber
                metallic: 0.3,
                perceptual_roughness: 0.4,
                emissive: Color::srgb(0.1, 0.05, 0.0).into(),
                ..default()
            }),
            asteroid: materials.add(StandardMaterial {
                base_color: Color::srgb(0.55, 0.5, 0.45), // Gray-brown
                metallic: 0.1,
                perceptual_roughness: 0.8,
                ..default()
            }),
            bullet: materials.add(StandardMaterial {
                base_color: Color::srgb(1.0, 1.0, 0.0), // Yellow
                emissive: Color::linear_rgb(2.0, 2.0, 0.0).into(),
                perceptual_roughness: 0.1,
                ..default()
            }),
        }
    }
}
