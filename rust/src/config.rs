use bevy::prelude::*;

/// Game tuning constants — mirror of TS Game.ts values
#[derive(Resource, Debug, Clone)]
pub struct AppConfig {
    pub playfield_width: f32,
    pub playfield_height: f32,
    // Ship
    pub ship_acceleration: f32,
    pub ship_rotation_speed: f32,
    pub ship_max_velocity: f32,
    pub ship_shoot_delay: f32,
    pub ship_radius: f32,
    // Bullets
    pub bullet_speed: f32,
    pub bullet_lifetime: f32,
    pub max_bullets_on_screen: usize,
    // Asteroids
    pub initial_asteroid_count: usize,
    pub asteroid_scores: [i32; 3],
    // Waves
    pub wave_asteroid_growth: f32,
    // Lives
    pub starting_lives: i32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            playfield_width: 80.0,
            playfield_height: 60.0,
            ship_acceleration: 8.0,
            ship_rotation_speed: 5.5,
            ship_max_velocity: 15.0,
            ship_shoot_delay: 0.15,
            ship_radius: 0.65,
            bullet_speed: 40.0,
            bullet_lifetime: 1.5,
            max_bullets_on_screen: 50,
            initial_asteroid_count: 4,
            asteroid_scores: [20, 50, 100],
            wave_asteroid_growth: 1.2,
            starting_lives: 3,
        }
    }
}
