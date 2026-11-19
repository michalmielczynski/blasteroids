use bevy::prelude::*;
use crate::app_state::AppState;
use crate::entities::ship::ShipMarker;

/// Handle input in the welcome/menu screen
pub fn handle_menu_input(
    keyboard: Res<ButtonInput<KeyCode>>,
    mut next_state: ResMut<NextState<AppState>>,
) {
    if keyboard.just_pressed(KeyCode::Space)
        || keyboard.just_pressed(KeyCode::Enter)
    {
        next_state.set(AppState::Playing);
    }
}

/// Handle input during gameplay — set ship flags
pub fn handle_game_input(
    keyboard: Res<ButtonInput<KeyCode>>,
    mut query: Query<&mut ShipMarker>,
) {
    let Ok(mut marker) = query.get_single_mut() else { return };

    marker.thrusting = keyboard.pressed(KeyCode::ArrowUp) || keyboard.pressed(KeyCode::KeyW);
    marker.rotating_left = keyboard.pressed(KeyCode::ArrowLeft) || keyboard.pressed(KeyCode::KeyA);
    marker.rotating_right = keyboard.pressed(KeyCode::ArrowRight) || keyboard.pressed(KeyCode::KeyD);
    marker.just_shot = keyboard.just_pressed(KeyCode::Space);
}

/// Pause toggle from Playing state
pub fn handle_pause_toggle(
    keyboard: Res<ButtonInput<KeyCode>>,
    mut next_state: ResMut<NextState<AppState>>,
) {
    if keyboard.just_pressed(KeyCode::KeyP) || keyboard.just_pressed(KeyCode::Escape) {
        next_state.set(AppState::Paused);
    }
}

/// Handle input while paused
pub fn handle_pause_input(
    keyboard: Res<ButtonInput<KeyCode>>,
    mut next_state: ResMut<NextState<AppState>>,
) {
    if keyboard.just_pressed(KeyCode::KeyP)
        || keyboard.just_pressed(KeyCode::Escape)
        || keyboard.just_pressed(KeyCode::Space)
    {
        next_state.set(AppState::Playing);
    }

    if keyboard.just_pressed(KeyCode::KeyR) {
        next_state.set(AppState::Playing);
    }

    if keyboard.just_pressed(KeyCode::KeyQ) {
        std::process::exit(0);
    }
}

/// Handle input on game over screen
pub fn handle_gameover_input(
    keyboard: Res<ButtonInput<KeyCode>>,
    mut next_state: ResMut<NextState<AppState>>,
) {
    if keyboard.just_pressed(KeyCode::Space)
        || keyboard.just_pressed(KeyCode::Enter)
    {
        next_state.set(AppState::Welcome);
    }

    if keyboard.just_pressed(KeyCode::KeyQ) {
        std::process::exit(0);
    }
}
