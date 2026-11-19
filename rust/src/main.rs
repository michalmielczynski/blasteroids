mod app_state;
mod config;
mod entities;
mod input;
mod systems;
mod ui;

use bevy::prelude::*;
use app_state::AppState;
use config::AppConfig;

fn main() {
    App::new()
        .add_plugins(
            DefaultPlugins
                .set(WindowPlugin {
                    primary_window: Some(Window {
                        title: "Blasteroids".to_string(),
                        resolution: (1280.0, 960.0).into(),
                        present_mode: bevy::window::PresentMode::AutoNoVsync,
                        ..default()
                    }),
                    ..default()
                }),
        )
        .insert_resource(AppConfig::default())
        .init_state::<AppState>()
        .init_resource::<entities::GameMaterials>()
        .add_systems(Startup, (setup, systems::initialize_game))
        // Welcome state
        .add_systems(Update, input::handle_menu_input.run_if(in_state(AppState::Welcome)))
        // Playing state — enter: spawn initial wave
        .add_systems(OnEnter(AppState::Playing), systems::spawn_wave)
        // Playing state — update (movement + shooting)
        .add_systems(
            Update,
            (
                input::handle_pause_toggle,
                input::handle_game_input,
                entities::ship::update_ship_movement,
                entities::ship::handle_shooting,
                entities::asteroid::update_asteroids,
                entities::bullet::update_bullets,
            )
            .run_if(in_state(AppState::Playing)),
        )
        // Collision and scoring (separate to avoid ResMut<Score> conflicts)
        .add_systems(Update, systems::check_collisions.run_if(in_state(AppState::Playing)))
        .add_systems(
            Update,
            (systems::cleanup_expired_entities, systems::check_wave_completion)
                .run_if(in_state(AppState::Playing)),
        )
        // Paused state
        .add_systems(Update, input::handle_pause_input.run_if(in_state(AppState::Paused)))
        // Game Over state
        .add_systems(Update, input::handle_gameover_input.run_if(in_state(AppState::GameOver)))
        .run();
}

fn setup(mut commands: Commands, cfg: Res<AppConfig>) {
    // Dark background
    commands.insert_resource(ClearColor(Color::srgb(0.0, 0.0, 0.067)));

    // Camera — orthographic for top-down view with fixed playfield size
    commands.spawn((
        Camera3d::default(),
        OrthographicProjection {
            scaling_mode: bevy::render::camera::ScalingMode::Fixed {
                width: cfg.playfield_width,
                height: cfg.playfield_height,
            },
            near: -100.0,
            far: 100.0,
            viewport_origin: Vec2::new(0.5, 0.5),
            scale: 1.0,
            area: Rect::default(),
        },
        Transform::from_xyz(0.0, 0.0, 10.0),
    ));

    // Lighting for PBR materials
    commands.insert_resource(AmbientLight {
        color: Color::srgb(0.25, 0.25, 0.375),
        brightness: 0.4,
    });

    commands.spawn((
        DirectionalLight {
            color: Color::srgb(1.0, 1.0, 0.93),
            illuminance: 1200.0,
            ..default()
        },
        Transform::from_xyz(5.0, 5.0, 10.0).looking_at(Vec3::ZERO, Vec3::Z),
    ));

    commands.spawn((
        DirectionalLight {
            color: Color::srgb(0.5, 0.5, 1.0),
            illuminance: 300.0,
            ..default()
        },
        Transform::from_xyz(-5.0, -3.0, 8.0).looking_at(Vec3::ZERO, Vec3::Z),
    ));

    // Welcome screen UI
    ui::welcome::setup_welcome_screen(&mut commands);
}
